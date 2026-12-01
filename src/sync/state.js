// Loreweaver sync: persistent state — device identity, hub registry,
// base tables (last-synced snapshot per handle) and the hub change log.
//
// Journal and base tables live in the derived SQLite index
// (data/_sync/loreweaver.sqlite). Legacy JSON/JSONL state files are imported
// once on first open and then left untouched.
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { getDatabase } from '../db/index.js';
import { importLegacySyncState } from '../db/legacy-sync.js';

const SYNC_DIR = '_sync';

/** Directory holding all sync state, under data root (data/_sync). */
export function syncStateDir(dataRoot) {
    return path.join(dataRoot, SYNC_DIR);
}

/**
 * Open the index database and run the one-time legacy import.
 * @param {string} dataRoot
 */
function stateDatabase(dataRoot) {
    const db = getDatabase(dataRoot);
    importLegacySyncState(db, dataRoot);
    return db;
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} sql
 * @param {...any} params
 * @returns {any}
 */
function getRow(db, sql, ...params) {
    return db.prepare(sql).get(...params);
}

/**
 * Load or create the local device identity. Never synced.
 * @param {string} dataRoot Absolute data root (data/)
 * @returns {Promise<{deviceId: string, created: number}>}
 */
export async function loadOrCreateDevice(dataRoot) {
    const db = stateDatabase(dataRoot);
    const deviceId = /** @type {{value: string} | undefined} */ (getRow(db, 'SELECT value FROM sync_meta WHERE key = ?', 'deviceId'));
    if (deviceId?.value) {
        const created = /** @type {{value: string} | undefined} */ (getRow(db, 'SELECT value FROM sync_meta WHERE key = ?', 'deviceCreated'));
        return { deviceId: deviceId.value, created: Number(created?.value) || 0 };
    }
    const device = { deviceId: crypto.randomUUID(), created: Date.now() };
    const set = db.prepare('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)');
    db.transaction(() => {
        set.run('deviceId', device.deviceId);
        set.run('deviceCreated', String(device.created));
    })();
    return device;
}

/**
 * Base table for one handle: what each file looked like at the last successful sync.
 * Rows live in sync_bases; lastHubSeq in sync_base_meta.
 */
export class BaseTable {
    /**
     * @param {string} dataRoot Absolute data root (data/)
     * @param {string} handle
     */
    constructor(dataRoot, handle) {
        this.dataRoot = dataRoot;
        this.handle = handle;
        /** @type {{lastHubSeq: number, files: Record<string, {hash: string, size: number, mtimeMs: number, hubRev: number}>}} */
        this.data = { lastHubSeq: 0, files: {} };
        /** @type {Map<string, 'set'|'delete'>} */
        this.pending = new Map();
        this.savedSeq = 0;
        this.dirty = false;
    }

    /** @returns {Promise<BaseTable>} */
    async load() {
        const db = stateDatabase(this.dataRoot);
        this.data = { lastHubSeq: 0, files: {} };
        this.pending.clear();
        this.dirty = false;
        const rows = db.prepare('SELECT path, hash, size, mtime_ms, hub_rev FROM sync_bases WHERE handle = ?').all(this.handle);
        for (const row of rows) {
            const r = /** @type {any} */ (row);
            this.data.files[r.path] = { hash: r.hash, size: r.size, mtimeMs: r.mtime_ms, hubRev: r.hub_rev };
        }
        const meta = /** @type {any} */ (getRow(db, 'SELECT last_hub_seq FROM sync_base_meta WHERE handle = ?', this.handle));
        this.data.lastHubSeq = Number(meta?.last_hub_seq) || 0;
        this.savedSeq = this.data.lastHubSeq;
        return this;
    }

    async save() {
        const db = stateDatabase(this.dataRoot);
        const upsert = db.prepare(`
            INSERT INTO sync_bases (handle, path, hash, size, mtime_ms, hub_rev)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(handle, path) DO UPDATE SET
                hash = excluded.hash, size = excluded.size,
                mtime_ms = excluded.mtime_ms, hub_rev = excluded.hub_rev
        `);
        const remove = db.prepare('DELETE FROM sync_bases WHERE handle = ? AND path = ?');
        const meta = db.prepare(`
            INSERT INTO sync_base_meta (handle, last_hub_seq) VALUES (?, ?)
            ON CONFLICT(handle) DO UPDATE SET last_hub_seq = excluded.last_hub_seq
        `);
        const seq = this.data.lastHubSeq;
        db.transaction(() => {
            for (const [relPath, op] of this.pending) {
                if (op === 'delete') {
                    remove.run(this.handle, relPath);
                    continue;
                }
                const entry = this.data.files[relPath];
                if (entry) {
                    upsert.run(this.handle, relPath, entry.hash, entry.size, entry.mtimeMs, entry.hubRev);
                }
            }
            meta.run(this.handle, seq);
        })();
        this.pending.clear();
        this.savedSeq = seq;
        this.dirty = false;
    }

    /**
     * Get the base entry for a path, or undefined.
     * @param {string} relPath
     */
    get(relPath) {
        return this.data.files[relPath];
    }

    /**
     * Record the new known state of a path.
     * @param {string} relPath
     * @param {{hash: string, size: number, mtimeMs: number, hubRev: number}} entry
     */
    set(relPath, entry) {
        this.data.files[relPath] = entry;
        this.pending.set(relPath, 'set');
        this.dirty = true;
    }

    /** Remove a path from the table (file deleted and synced). */
    delete(relPath) {
        if (relPath in this.data.files) {
            delete this.data.files[relPath];
            this.pending.set(relPath, 'delete');
            this.dirty = true;
        }
    }

    /** All tracked paths. */
    paths() {
        return Object.keys(this.data.files);
    }

    /** Persist only if something changed. */
    async saveIfDirty() {
        if (this.dirty || this.data.lastHubSeq !== this.savedSeq) {
            await this.save();
        }
    }
}

/**
 * Hub-side change log (append-only journal) plus a rebuildable index.
 * Table: sync_changes. Row: { seq, path, op: 'put'|'delete', hash, size, deviceId, ts }
 */
export class ChangeLog {
    /**
     * @param {string} dataRoot Absolute data root (data/)
     * @param {string} handle
     */
    constructor(dataRoot, handle) {
        this.dataRoot = dataRoot;
        this.handle = handle;
        this.loaded = false;
    }

    /** Open the journal (legacy import runs on first use). */
    async load() {
        stateDatabase(this.dataRoot);
        this.loaded = true;
        return this;
    }

    /**
     * Append a change. Caller supplies everything except seq/ts.
     * @param {{path: string, op: 'put'|'delete', hash: string|null, size: number|null, deviceId: string}} change
     * @returns {object} The stored entry including seq and ts
     */
    append(change) {
        const db = stateDatabase(this.dataRoot);
        const entry = { seq: 0, ts: Date.now(), ...change };
        const insert = db.prepare(`
            INSERT INTO sync_changes (handle, seq, path, op, hash, size, device_id, ts)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        db.transaction(() => {
            const next = Number(getRow(db, 'SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM sync_changes WHERE handle = ?', this.handle)?.seq ?? 1);
            entry.seq = next;
            insert.run(this.handle, entry.seq, entry.path, entry.op, entry.hash, entry.size, entry.deviceId, entry.ts);
        })();
        return entry;
    }

    /**
     * Every entry, oldest first. Used to rebuild the in-memory index once.
     * @returns {object[]}
     */
    all() {
        const db = stateDatabase(this.dataRoot);
        const rows = db.prepare('SELECT seq, path, op, hash, size, device_id, ts FROM sync_changes WHERE handle = ? ORDER BY seq').all(this.handle);
        return rows.map((row) => {
            const r = /** @type {any} */ (row);
            return { seq: r.seq, path: r.path, op: r.op, hash: r.hash, size: r.size, deviceId: r.device_id, ts: r.ts };
        });
    }

    /** Highest seq handed out. */
    currentSeq() {
        const db = stateDatabase(this.dataRoot);
        return Number(getRow(db, 'SELECT COALESCE(MAX(seq), 0) AS seq FROM sync_changes WHERE handle = ?', this.handle)?.seq ?? 0);
    }

    /**
     * Latest entry per path with seq > since, ordered by seq.
     * @param {number} since Return changes with seq > this
     * @param {number} [limit] Max entries returned
     * @returns {{changes: object[], nextSince: number}} nextSince is where the next page should start
     */
    since(since, limit = 5000) {
        const db = stateDatabase(this.dataRoot);
        const rows = db.prepare(`
            SELECT seq, path, op, hash, size, device_id, ts FROM (
                SELECT seq, path, op, hash, size, device_id, ts,
                       ROW_NUMBER() OVER (PARTITION BY path ORDER BY seq DESC) AS rn
                FROM sync_changes
                WHERE handle = ? AND seq > ?
            ) WHERE rn = 1 ORDER BY seq
        `).all(this.handle, since);
        /** @type {object[]} */
        const changes = rows.map((row) => {
            const r = /** @type {any} */ (row);
            return { seq: r.seq, path: r.path, op: r.op, hash: r.hash, size: r.size, deviceId: r.device_id, ts: r.ts };
        });
        const current = this.currentSeq();
        if (changes.length <= limit) {
            return { changes, nextSince: current };
        }
        const page = changes.slice(0, limit);
        return { changes: page, nextSince: page[page.length - 1].seq };
    }
}

/**
 * Hub device registry. Table: sync_devices
 * { deviceId: { name, tokenHash, created, lastSeen } }
 */
export class HubRegistry {
    /**
     * @param {string} dataRoot Absolute data root (data/)
     */
    constructor(dataRoot) {
        this.dataRoot = dataRoot;
        /** @type {{devices: Record<string, {name: string, tokenHash: string, created: number, lastSeen: number}>}} */
        this.data = { devices: {} };
        /** @type {Set<string>} */
        this.upserted = new Set();
        /** @type {Set<string>} */
        this.removed = new Set();
    }

    /** @returns {Promise<HubRegistry>} */
    async load() {
        const db = stateDatabase(this.dataRoot);
        this.data = { devices: {} };
        this.upserted.clear();
        this.removed.clear();
        const rows = db.prepare('SELECT device_id, name, token_hash, created, last_seen FROM sync_devices').all();
        for (const row of rows) {
            const r = /** @type {any} */ (row);
            this.data.devices[r.device_id] = {
                name: r.name,
                tokenHash: r.token_hash,
                created: r.created,
                lastSeen: r.last_seen,
            };
        }
        return this;
    }

    /**
     * Re-read devices (the CLI creates/revokes tokens in another process).
     * Cheap: the registry has a handful of rows.
     * @returns {Promise<void>}
     */
    async reloadIfChanged() {
        await this.load();
    }

    /**
     * Register or refresh a device.
     * @param {string} deviceId
     * @param {{name?: string, tokenHash?: string, created?: number}} patch
     */
    upsert(deviceId, patch) {
        const existing = this.data.devices[deviceId] ?? { name: '', tokenHash: '', created: Date.now(), lastSeen: 0 };
        const merged = { ...existing, ...patch, lastSeen: Date.now() };
        this.data.devices[deviceId] = merged;
        this.upserted.add(deviceId);
        this.removed.delete(deviceId);
        return merged;
    }

    /** Remove a device (revoked token). */
    remove(deviceId) {
        delete this.data.devices[deviceId];
        this.removed.add(deviceId);
        this.upserted.delete(deviceId);
    }

    /**
     * Find a device by token hash (constant-time-ish compare per entry).
     * @param {string} tokenHash sha256 hex of the raw token
     * @returns {{deviceId: string, device: object} | null}
     */
    findByTokenHash(tokenHash) {
        for (const [deviceId, device] of Object.entries(this.data.devices)) {
            if (safeEqual(device.tokenHash ?? '', tokenHash)) {
                return { deviceId, device };
            }
        }
        return null;
    }

    async save() {
        const db = stateDatabase(this.dataRoot);
        const upsert = db.prepare(`
            INSERT INTO sync_devices (device_id, name, token_hash, created, last_seen)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(device_id) DO UPDATE SET
                name = excluded.name, token_hash = excluded.token_hash,
                created = excluded.created, last_seen = excluded.last_seen
        `);
        const remove = db.prepare('DELETE FROM sync_devices WHERE device_id = ?');
        const upserted = [...this.upserted];
        const removed = [...this.removed];
        db.transaction(() => {
            for (const deviceId of upserted) {
                const device = this.data.devices[deviceId];
                if (device) {
                    upsert.run(deviceId, device.name, device.tokenHash, device.created, device.lastSeen);
                }
            }
            for (const deviceId of removed) {
                remove.run(deviceId);
            }
        })();
        this.upserted.clear();
        this.removed.clear();
    }
}

/** sha256 hex of a string (for token hashing). */
export function sha256Hex(text) {
    return crypto.createHash('sha256').update(text).digest('hex');
}

/** Timing-safe string compare (padded to equal length). */
export function safeEqual(a, b) {
    const ab = Buffer.from(a.padEnd(64, '\0'));
    const bb = Buffer.from(b.padEnd(64, '\0'));
    return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/** Atomic JSON write: temp + rename. */
export async function atomicWriteJson(file, data) {
    const dir = path.dirname(file);
    await fsp.mkdir(dir, { recursive: true });
    const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${Date.now()}.tmp`);
    try {
        await fsp.writeFile(tmp, JSON.stringify(data, null, 4), 'utf-8');
        await fsp.rename(tmp, file);
    } catch (err) {
        try {
            await fsp.unlink(tmp);
        } catch { /* ignore */ }
        throw err;
    }
}

/** Read JSON file or return null on any failure. */
export async function readJsonOrNull(file) {
    try {
        return JSON.parse(await fsp.readFile(file, 'utf-8'));
    } catch {
        return null;
    }
}
