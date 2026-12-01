// @ts-check
// Schema migrations for the derived SQLite index.
//
// Rules:
//   - Every migration is additive and idempotent; it runs once, inside a
//     transaction, guarded by PRAGMA user_version.
//   - The database is derived. User data (chats, characters, worlds, PNGs)
//     stays canonical on disk; only sync bookkeeping is authoritative here.
//   - Bump the array, never edit a shipped migration.

/**
 * @typedef {(db: import('better-sqlite3').Database) => void} Migration
 */

/** @type {Migration[]} */
export const MIGRATIONS = [
    // v1 - sync journal and base tables (moved out of JSON/JSONL state files).
    (db) => {
        db.exec(`
            CREATE TABLE IF NOT EXISTS sync_meta (
                key   TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sync_devices (
                device_id  TEXT PRIMARY KEY,
                name       TEXT NOT NULL,
                token_hash TEXT NOT NULL UNIQUE,
                created    INTEGER NOT NULL,
                last_seen  INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS sync_bases (
                handle   TEXT NOT NULL,
                path     TEXT NOT NULL,
                hash     TEXT NOT NULL,
                size     INTEGER NOT NULL,
                mtime_ms INTEGER NOT NULL,
                hub_rev  INTEGER NOT NULL,
                PRIMARY KEY (handle, path)
            );

            CREATE TABLE IF NOT EXISTS sync_base_meta (
                handle       TEXT PRIMARY KEY,
                last_hub_seq INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS sync_changes (
                handle    TEXT NOT NULL,
                seq       INTEGER NOT NULL,
                path      TEXT NOT NULL,
                op        TEXT NOT NULL CHECK (op IN ('put', 'delete')),
                hash      TEXT,
                size      INTEGER,
                device_id TEXT NOT NULL,
                ts        INTEGER NOT NULL,
                PRIMARY KEY (handle, seq)
            );

            CREATE INDEX IF NOT EXISTS sync_changes_path
                ON sync_changes (handle, path, seq);
        `);
    },
];
