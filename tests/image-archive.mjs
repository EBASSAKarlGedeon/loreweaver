import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import dns from 'node:dns/promises';
import { Readable } from 'node:stream';
import express from 'express';
import { router, discover } from '../src/endpoints/image-archive.js';
import { read, write } from '../src/character-card-parser.js';
import { publicAddress, imageType, downloadImage } from '../src/image-download.js';
import { mapImages } from '../public/scripts/card-images.js';
import { filterGallery } from '../public/scripts/extensions/gallery/sources.js';

test('mixes gallery sources and filters multi-source images once', () => {
    const old = { src: 'custom/older.png', saved: 1 };
    const manual = { src: 'custom/gallery-upload-4.jpg', saved: 4 };
    const notes = { src: '/api/images/archive/file/a.png', saved: 2, sources: ['creator_notes', 'alternate_greetings'] };
    const lore = { src: '/api/images/archive/file/b.png', saved: 3, sources: ['character_book'] };
    const select = source => filterGallery([old, manual], [notes, lore], source, { field: 'date', order: 'desc' });
    assert.deepEqual(select('all'), [manual, lore, notes, old]);
    assert.deepEqual(select('archived'), [lore, notes]);
    assert.deepEqual(select('creator_notes'), [notes]);
    assert.deepEqual(select('greetings'), [notes]);
    assert.deepEqual(select('manual'), [manual]);
    assert.deepEqual(select('regular'), [old]);
});

const url = 'https://images.example/a.png?x=1&y=2';
const note = '<img alt="example" src="https://images.example/a.png?x=1&amp;y=2">';
const card = { chat: 'private', fav: true, data: {
    name: 'Example', creator_notes: note, first_mes: '![alt](' + url + ')',
    alternate_greetings: ['<style>.card { background: url("' + url + '") }</style>'],
    character_book: { entries: [{ content: note }] },
} };

test('detects card sources without replacing ordinary links or reading chat', () => {
    const found = discover({ ...structuredClone(card), chat: '![x](https://other.example/x)' });
    assert.equal(found.size, 1);
    assert.equal(discover({ description: '![img](https://files.catbox.moe/(this part changes).jpg)' }).size, 0);
    assert.deepEqual([...found.get(url)], ['creator_notes', 'first_mes', 'alternate_greetings', 'css', 'character_book']);
    assert.equal(mapImages(note + url, () => '/local'), '<img alt="example" src="/local">' + url);
    assert.equal(discover(structuredClone(card), ['css']).get(url).has('alternate_greetings'), false);
});

test('rejects non-public addresses and HTML responses', async () => {
    for (const ip of ['::1', '127.0.0.1', '10.1.2.3', '::ffff:192.168.1.1', '169.254.169.254', 'fc00::1']) {
        assert.equal(publicAddress(ip), false);
    }
    await assert.rejects(downloadImage('http://127.0.0.1/test.png'), /blocked/);
    assert.equal(imageType(Buffer.from('<html>not a photo</html>')), undefined);
});

test('does not follow redirects into a private network', async t => {
    t.mock.method(dns, 'lookup', async () => ({ address: '8.8.8.8' }));
    const get = t.mock.method(https, 'get', (address, options, done) => {
        const response = Readable.from([]);
        response.statusCode = 302;
        response.headers = { location: 'https://[::1]/photo.png' };
        done(response);
        return response;
    });
    await assert.rejects(downloadImage(url), /blocked/);
    assert.equal(get.mock.callCount(), 1);
});

test('isolated card lifecycle, storage, and offline exports', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lw-archive-'));
    const avatar = 'Example.png';
    const image = fs.readFileSync(new URL('../public/img/apple-icon-114x114.png', import.meta.url));
    const original = write(image, JSON.stringify(card));
    const source = path.join(root, avatar);
    fs.writeFileSync(source, original);
    const prefs = path.join(root, 'settings.json');
    fs.writeFileSync(prefs, JSON.stringify({ power_user: { forbid_external_media: true } }));
    const app = express();
    app.use(express.json(), (req, res, next) => {
        req.user = { directories: { root, characters: root } };
        next();
    }, router);
    const server = app.listen(0, '127.0.0.1');
    t.after(() => {
        server.close();
        fs.rmSync(root, { recursive: true, force: true });
    });
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    async function api(action, extra = {}) {
        const res = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, avatar, ...extra }) });
        assert.equal(res.status, 200);
        return ['embed', 'zip'].includes(action) ? Buffer.from(await res.arrayBuffer()) : res.json();
    }
    let payload = image;
    t.mock.method(dns, 'lookup', async () => ({ address: '8.8.8.8' }));
    const get = t.mock.method(https, 'get', (address, options, done) => {
        const response = Readable.from([payload]);
        response.statusCode = 200;
        done(response);
        return response;
    });
    assert.equal((await api('scan'))[0].file, undefined);
    assert.equal((await api('scan', { allowed: true }))[0].file, undefined);
    assert.equal(get.mock.callCount(), 0);
    fs.writeFileSync(prefs, JSON.stringify({ power_user: { forbid_external_media: true, external_media_allowed_overrides: [avatar] } }));
    const [row] = await api('scan', { allowed: true });
    assert.match(get.mock.calls[0].arguments[1].headers['User-Agent'], /^Loreweaver\//);
    assert.equal(row.size, image.length);
    assert.deepEqual(Buffer.from(await (await fetch(base + '/file/' + row.file)).arrayBuffer()), image);
    await api('scan', { allowed: true });
    assert.equal(get.mock.callCount(), 1);
    const offline = JSON.parse(read(await api('embed')));
    assert.ok(offline.data.creator_notes.includes('data:image/png;base64,'));
    assert.equal(offline.chat, undefined);
    assert.equal(offline.fav, false);
    const zip = await api('zip');
    assert.ok(zip.includes('images.json') && zip.includes('character.png') && zip.includes(row.file));
    assert.deepEqual(fs.readFileSync(source), original);
    payload = Buffer.from('<html>Image unavailable</html>');
    const failedRefresh = await api('scan', { allowed: true, refresh: url });
    assert.equal(failedRefresh[0].file, row.file);
    assert.match(failedRefresh[0].error, /Unsupported/);
    payload = fs.readFileSync(new URL('../public/img/apple-icon-144x144.png', import.meta.url));
    const versions = await api('scan', { allowed: true, refresh: url });
    assert.equal(versions.length, 2);
    assert.equal(versions[1].previous, true);
    assert.equal((await api('scan', { allowed: true }))[0].file, versions[0].file);
    await api('duplicate', { target: 'Copy.png' });
    await api('rename', { target: 'Renamed.png' });
    await api('clear', { avatar: 'Renamed.png' });
    const retained = await api('list');
    assert.equal(retained.length, 2);
    assert.ok(retained.every(r => r.avatar === 'Copy.png' && r.file));
    await api('remove', { avatar: 'Copy.png', file: row.file });
    assert.equal((await api('list')).length, 1);
});
