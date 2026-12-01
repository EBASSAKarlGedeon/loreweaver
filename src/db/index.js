// @ts-check
// Derived SQLite index: one database per data root, opened lazily.
//
// Canonical storage stays on disk (JSON/JSONL/PNG). Anything in this database
// can be rebuilt from files except sync bookkeeping (journal, base tables,
// device registry), which is authoritative here.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { MIGRATIONS } from './migrations.js';

/** @typedef {import('better-sqlite3').Database} SqliteDatabase */

// Load the native driver lazily-enough: a missing binary (e.g. Termux/Android,
// where better-sqlite3 ships no prebuild) must not take the whole server down
// at import time. Only sync features fail, with a clear message.
/** @type {typeof import('better-sqlite3') | null} */
let DatabaseCtor = null;
/** @type {Error | null} */
let driverError = null;
try {
    DatabaseCtor = createRequire(import.meta.url)('better-sqlite3');
} catch (error) {
    driverError = /** @type {Error} */ (error);
}

/** @type {Map<string, import('better-sqlite3').Database>} */
const connections = new Map();

/**
 * Path of the index database for a data root.
 * @param {string} dataRoot
 * @returns {string}
 */
export function databaseFile(dataRoot) {
    return path.join(path.resolve(dataRoot), '_sync', 'loreweaver.sqlite');
}

/**
 * Open (or reuse) the index database for a data root and run migrations.
 * @param {string} dataRoot
 * @returns {SqliteDatabase}
 */
export function getDatabase(dataRoot) {
    const file = databaseFile(dataRoot);
    const existing = connections.get(file);
    if (existing) {
        return existing;
    }
    if (!DatabaseCtor) {
        throw new Error(`SQLite driver unavailable: ${driverError?.message ?? 'better-sqlite3 did not load'}. Rebuild it for this platform (see docs/SYNC-ONBOARDING.md).`);
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseCtor(file);
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('busy_timeout = 5000');
    db.pragma('foreign_keys = ON');
    migrate(db);
    connections.set(file, db);
    return db;
}

/**
 * Close one data root's connection (tests, shutdown).
 * @param {string} dataRoot
 */
export function closeDatabase(dataRoot) {
    const file = databaseFile(dataRoot);
    const db = connections.get(file);
    if (db) {
        db.close();
        connections.delete(file);
    }
}

/** Close every open connection. */
export function closeAllDatabases() {
    for (const db of connections.values()) {
        db.close();
    }
    connections.clear();
}

/**
 * Run pending migrations. Each step commits with its user_version bump.
 * @param {SqliteDatabase} db
 */
function migrate(db) {
    const current = Number(db.pragma('user_version', { simple: true }));
    if (current > MIGRATIONS.length) {
        throw new Error(`Database schema v${current} is newer than this build (v${MIGRATIONS.length}); downgrade is not supported.`);
    }
    for (let version = current; version < MIGRATIONS.length; version++) {
        const step = MIGRATIONS[version];
        db.transaction(() => {
            step(db);
            db.pragma(`user_version = ${version + 1}`);
        })();
    }
}
