// @ts-check
// One-time import of the pre-SQLite sync state files into the index database.
//
// Legacy layout (data/_sync/):
//   device.json              device identity
//   hub.json                 { devices: { id: { name, tokenHash, created, lastSeen } } }
//   state-<handle>.json      { lastHubSeq, files: { path: { hash, size, mtimeMs, hubRev } } }
//   changes-<handle>.jsonl   one JSON change per line
//
// The files are left untouched after import as a rollback reference; they are
// no longer read or written once sync_meta.legacy-sync-import is set.
import fs from 'node:fs';
import path from 'node:path';

/** @typedef {import('better-sqlite3').Database} SqliteDatabase */

const IMPORT_MARKER = 'legacy-sync-import';

/**
 * @param {SqliteDatabase} db
 * @param {string} sql
 * @param {...any} params
 * @returns {any}
 */
function getRow(db, sql, ...params) {
    return db.prepare(sql).get(...params);
}

/**
 * Import legacy sync state once per database. Safe to call on every open.
 * @param {SqliteDatabase} db
 * @param {string} dataRoot
 */
export function importLegacySyncState(db, dataRoot) {
    const marker = db.prepare('SELECT value FROM sync_meta WHERE key = ?').get(IMPORT_MARKER);
    if (marker) {
        return;
    }
    const syncDir = path.join(path.resolve(dataRoot), '_sync');
    db.transaction(() => {
        importDevice(db, syncDir);
        importHubRegistry(db, syncDir);
        importBaseTables(db, syncDir);
        importChangeLogs(db, syncDir);
        db.prepare('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)').run(IMPORT_MARKER, '1');
    })();
}

/**
 * @param {SqliteDatabase} db
 * @param {string} syncDir
 */
function importDevice(db, syncDir) {
    const existing = db.prepare('SELECT value FROM sync_meta WHERE key = ?').get('deviceId');
    if (existing) {
        return;
    }
    const device = readJson(path.join(syncDir, 'device.json'));
    if (!device || typeof device.deviceId !== 'string' || !device.deviceId) {
        return;
    }
    const set = db.prepare('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)');
    set.run('deviceId', device.deviceId);
    set.run('deviceCreated', String(Number(device.created) || Date.now()));
}

/**
 * @param {SqliteDatabase} db
 * @param {string} syncDir
 */
function importHubRegistry(db, syncDir) {
    const count = Number(getRow(db, 'SELECT COUNT(*) AS n FROM sync_devices')?.n ?? 0);
    if (count > 0) {
        return;
    }
    const registry = readJson(path.join(syncDir, 'hub.json'));
    const devices = registry && typeof registry.devices === 'object' && registry.devices ? registry.devices : {};
    const insert = db.prepare(`
        INSERT OR IGNORE INTO sync_devices (device_id, name, token_hash, created, last_seen)
        VALUES (?, ?, ?, ?, ?)
    `);
    for (const [id, device] of Object.entries(devices)) {
        if (!device || typeof device !== 'object') {
            continue;
        }
        const d = /** @type {Record<string, unknown>} */ (device);
        // Without a token hash the device could never authenticate, and an
        // empty value would collide with any other such entry.
        if (typeof d.tokenHash !== 'string' || !d.tokenHash) {
            continue;
        }
        insert.run(
            id,
            typeof d.name === 'string' ? d.name : '',
            d.tokenHash,
            Number(d.created) || 0,
            Number(d.lastSeen) || 0,
        );
    }
}

/**
 * @param {SqliteDatabase} db
 * @param {string} syncDir
 */
function importBaseTables(db, syncDir) {
    let names = [];
    try {
        names = fs.readdirSync(syncDir);
    } catch {
        return;
    }
    const insertFile = db.prepare(`
        INSERT OR REPLACE INTO sync_bases (handle, path, hash, size, mtime_ms, hub_rev)
        VALUES (?, ?, ?, ?, ?, ?)
    `);
    const insertMeta = db.prepare('INSERT OR REPLACE INTO sync_base_meta (handle, last_hub_seq) VALUES (?, ?)');
    for (const name of names) {
        if (!name.startsWith('state-') || !name.endsWith('.json')) {
            continue;
        }
        const handle = name.slice('state-'.length, -'.json'.length);
        if (!handle || handle.includes('/') || handle.includes('\\')) {
            continue;
        }
        const count = Number(getRow(db, 'SELECT COUNT(*) AS n FROM sync_bases WHERE handle = ?', handle)?.n ?? 0);
        if (count > 0) {
            continue;
        }
        const state = readJson(path.join(syncDir, name));
        if (!state || typeof state !== 'object') {
            continue;
        }
        insertMeta.run(handle, Number(state.lastHubSeq) || 0);
        const files = state.files && typeof state.files === 'object' ? state.files : {};
        for (const [relPath, entry] of Object.entries(files)) {
            if (!entry || typeof entry !== 'object') {
                continue;
            }
            const e = /** @type {Record<string, unknown>} */ (entry);
            insertFile.run(
                handle,
                relPath,
                typeof e.hash === 'string' ? e.hash : '',
                Number(e.size) || 0,
                Number(e.mtimeMs) || 0,
                Number(e.hubRev) || 0,
            );
        }
    }
}

/**
 * @param {SqliteDatabase} db
 * @param {string} syncDir
 */
function importChangeLogs(db, syncDir) {
    let names = [];
    try {
        names = fs.readdirSync(syncDir);
    } catch {
        return;
    }
    const insert = db.prepare(`
        INSERT OR IGNORE INTO sync_changes (handle, seq, path, op, hash, size, device_id, ts)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const name of names) {
        if (!name.startsWith('changes-') || !name.endsWith('.jsonl')) {
            continue;
        }
        const handle = name.slice('changes-'.length, -'.jsonl'.length);
        if (!handle || handle.includes('/') || handle.includes('\\')) {
            continue;
        }
        const count = Number(getRow(db, 'SELECT COUNT(*) AS n FROM sync_changes WHERE handle = ?', handle)?.n ?? 0);
        if (count > 0) {
            continue;
        }
        let raw = '';
        try {
            raw = fs.readFileSync(path.join(syncDir, name), 'utf-8');
        } catch {
            continue;
        }
        for (const line of raw.split('\n')) {
            const trimmed = line.trim();
            if (!trimmed) {
                continue;
            }
            let entry;
            try {
                entry = JSON.parse(trimmed);
            } catch {
                continue; // corrupt line: skip, matching the old reader
            }
            if (!entry || typeof entry !== 'object' || typeof entry.seq !== 'number' || typeof entry.path !== 'string') {
                continue;
            }
            const op = entry.op === 'delete' ? 'delete' : 'put';
            insert.run(
                handle,
                entry.seq,
                entry.path,
                op,
                typeof entry.hash === 'string' ? entry.hash : null,
                entry.size === null || entry.size === undefined ? null : Number(entry.size),
                typeof entry.deviceId === 'string' ? entry.deviceId : 'legacy',
                Number(entry.ts) || Date.now(),
            );
        }
    }
}

/**
 * @param {string} file
 * @returns {any}
 */
function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf-8'));
    } catch {
        return null;
    }
}
