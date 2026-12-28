import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import express from 'express';
import archiver from 'archiver';
import sanitize from 'sanitize-filename';
import { sync as writeAtomic } from 'write-file-atomic';
import { read, write, unsetPrivateFields } from '../character-card-parser.js';
import { imageUrl, visitCard } from '../../public/scripts/card-images.js';
import { downloadImage } from '../image-download.js';
import { SETTINGS_FILE } from '../constants.js';

export const router = express.Router();
const pending = new Map();
const filePattern = /^[a-f0-9]{64}\.(png|jpeg|gif|webp|avif)$/;

function folder(req) {
    return path.join(req.user.directories.root, 'image-archive');
}

function load(dir) {
    const file = path.join(dir, 'index.json');
    if (!fs.existsSync(file)) return [];
    const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const row of rows) {
        if (row.file && (!filePattern.test(row.file) || !fs.existsSync(path.join(dir, row.file)))) {
            delete row.file;
            row.error = 'Local file missing';
        }
    }
    return rows;
}

function cardPath(req, avatar) {
    if (typeof avatar !== 'string' || sanitize(avatar) !== avatar || !avatar.endsWith('.png')) throw Error('Invalid avatar');
    return path.join(req.user.directories.characters, avatar);
}

router.get('/file/:name', (req, res) => {
    if (!filePattern.test(req.params.name)) return res.sendStatus(404);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', 'private, no-cache');
    return res.sendFile(req.params.name, { root: folder(req) });
});

export function discover(card, disabled = []) {
    const urls = new Map();
    visitCard(card, (url, field, css) => {
        if (disabled.includes(field) || (css && disabled.includes('css'))) return;
        if (!urls.has(url)) urls.set(url, new Set());
        urls.get(url).add(field);
        if (css) urls.get(url).add('css');
    });
    return urls;
}

function downloadsAllowed(req, avatar) {
    if (req.body.allowed !== true) return false;
    const settingsPath = path.join(req.user.directories.root, SETTINGS_FILE);
    if (!fs.existsSync(settingsPath)) return false;
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    const prefs = settings.power_user;
    if (!prefs || settings.extension_settings?.imageArchive?.enabled === false) return false;
    if (prefs.external_media_allowed_overrides?.includes(avatar)) return true;
    if (prefs.external_media_forbidden_overrides?.includes(avatar)) return false;
    return prefs.forbid_external_media === false;
}

async function scan(req, dir, rows) {
    const { avatar, disabled, retry, refresh, manual } = req.body;
    const card = JSON.parse(read(await fs.promises.readFile(cardPath(req, avatar))));
    const sources = discover(card, disabled);
    // Discard stale failed discoveries without removing any saved images.
    for (let i = rows.length - 1; i >= 0; i--) {
        const row = rows[i];
        if (row.avatar === avatar && !row.file && row.error && !imageUrl(row.url)) rows.splice(i, 1);
    }
    const allowed = sources.size > 0 && downloadsAllowed(req, avatar);
    const current = new Map(rows.filter(r => r.avatar === avatar && !r.previous).map(r => [r.url, r]));
    for (const row of current.values()) row.fields = [];
    for (const [url, fields] of sources) {
        let row = current.get(url);
        if (!row) {
            row = { avatar, url };
            rows.push(row);
        }
        row.fields = [...fields];
        if (refresh && refresh !== url) continue;
        if (row.file && !refresh && !(retry && row.error)) continue;
        if (row.removed && !manual) continue;
        if (row.error && !retry && !refresh && row.error !== 'Local file missing') continue;
        if (!allowed || req.res?.destroyed) continue;
        delete row.removed;
        try {
            const { bytes, type } = await downloadImage(url);
            const file = createHash('sha256').update(bytes).digest('hex') + '.' + type;
            const dest = path.join(dir, file);
            if (!fs.existsSync(dest)) writeAtomic(dest, bytes);
            if (row.file && row.file !== file) {
                // Keep the old version accessible without exporting stale assets.
                rows.push({ ...row, fields: [], previous: true });
            }
            Object.assign(row, { file, size: bytes.length, saved: Date.now() });
            delete row.error;
        } catch (error) {
            row.error = error.message;
        }
    }
}

function exportCard(req, res, dir, rows) {
    const { avatar, action } = req.body;
    const png = fs.readFileSync(cardPath(req, avatar));
    const card = JSON.parse(read(png));
    unsetPrivateFields(card);
    delete card.json_data;
    const urls = discover(card);
    const assets = rows.filter(r => r.avatar === avatar && r.file && !r.previous && urls.has(r.url));
    const files = [...new Set(assets.map(r => r.file))];
    if (action === 'zip') {
        const zip = archiver('zip');
        zip.on('error', err => res.destroy(err));
        res.type('application/zip');
        zip.pipe(res);
        zip.append(write(png, JSON.stringify(card)), { name: 'character.png' });
        zip.append(JSON.stringify(assets.map(({ url, file, fields }) => ({ url, file, fields })), null, 2), { name: 'images.json' });
        for (const file of files) zip.file(path.join(dir, file), { name: file });
        return zip.finalize();
    }
    if (urls.size !== assets.length) return res.status(409).send('Archive all referenced images first.');
    const lookup = new Map(assets.map(r => [r.url, r]));
    let total = 0;
    visitCard(card, url => {
        const { file, size } = lookup.get(url);
        total += size;
        if (total > 12 * 1024 * 1024) return;
        return 'data:image/' + file.split('.')[1] + ';base64,' + fs.readFileSync(path.join(dir, file)).toString('base64');
    });
    if (total > 12 * 1024 * 1024) return res.status(413).send('Embedded images exceed 12 MiB. Use portable ZIP.');
    res.type('image/png').send(write(png, JSON.stringify(card)));
}

async function update(req, res, dir) {
    const { action, avatar, target, file } = req.body;
    fs.mkdirSync(dir, { recursive: true });
    let rows = load(dir);
    const obsolete = new Set();
    switch (action) {
        case 'scan':
            await scan(req, dir, rows);
            break;
        case 'duplicate':
        case 'rename':
            cardPath(req, target);
            if (avatar === target) break;
            for (const row of rows.filter(r => r.avatar === avatar)) {
                if (action === 'rename') row.avatar = target;
                else rows.push({ ...row, avatar: target });
            }
            break;
        case 'remove':
        case 'clear':
            rows = rows.filter(row => {
                if (row.avatar !== avatar || (action === 'remove' && row.file !== file)) return true;
                if (row.file) obsolete.add(row.file);
                if (action === 'clear' || row.previous) return false;
                delete row.file;
                delete row.error;
                row.removed = true;
                return true;
            });
            break;
        default: return res.sendStatus(400);
    }
    writeAtomic(path.join(dir, 'index.json'), JSON.stringify(rows));
    for (const name of obsolete) {
        if (!rows.some(row => row.file === name)) fs.rmSync(path.join(dir, name), { force: true });
    }
    res.json(rows);
}

// Serialize mutations per user so a concurrent rename or refresh cannot lose associations.
router.post('/', async (req, res) => {
    const dir = folder(req);
    try {
        if (req.body.action === 'list') return res.json(load(dir));
        if (['zip', 'embed'].includes(req.body.action)) return await exportCard(req, res, dir, load(dir));
        const job = (pending.get(dir) ?? Promise.resolve()).catch(() => {}).then(() => update(req, res, dir));
        pending.set(dir, job);
        try { await job; } finally {
            if (pending.get(dir) === job) pending.delete(dir);
        }
    } catch (error) {
        console.error('Image archive operation failed', error);
        if (!res.headersSent) res.status(500).send('Could not process the character archive.');
    }
});
