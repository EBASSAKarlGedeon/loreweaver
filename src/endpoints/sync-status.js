// Loreweaver sync: browser-facing status endpoints (login-protected).
// Mounted at /api/sync-status. These are for the UI status block only;
// device-to-hub traffic stays on /api/sync with bearer tokens.
import fs from 'node:fs';
import path from 'node:path';

import express from 'express';

import { getConfigValue } from '../util.js';
import { requireLoginMiddleware } from '../users.js';
import { readSettingsApplied } from '../sync/settings-applied.js';

const router = express.Router();

/** Read sync config with safe fallbacks. */
function readSyncConfig() {
    const get = (key, fallback) => {
        try {
            return getConfigValue(key, fallback);
        } catch {
            return fallback;
        }
    };
    return {
        enabled: !!get('sync.enabled', false),
        role: String(get('sync.role', 'client')),
        hubUrl: String(get('sync.hubUrl', '')),
        intervalSeconds: Math.max(10, Number(get('sync.intervalSeconds', 60))),
    };
}

/**
 * What sync last wrote to settings.json, so the browser can re-apply settings
 * only when sync replaced them. The file's own hash is deliberately not
 * reported: the browser rewrites settings.json on every save, and treating
 * that as "sync changed settings" re-ran the whole boot loader for no reason
 * (PITFALLS #58).
 * @param {string} handle
 * @returns {{hash: string, at: number}|null}
 */
function settingsApplied(handle) {
    return readSettingsApplied(globalThis.DATA_ROOT, handle);
}

/**
 * GET /api/sync-status — current scheduler state for the logged-in user.
 * Returns 200 with { enabled: false } when sync is off, so the UI can hide.
 */
router.get('/', requireLoginMiddleware, async (_request, response) => {
    const config = readSyncConfig();
    if (!config.enabled) {
        response.json({ enabled: false });
        return;
    }
    const { lastRunResult } = await import('../sync/index.js');
    const handle = _request.user?.handle ?? 'default-user';
    response.json({
        enabled: true,
        role: config.role,
        hubUrl: config.hubUrl,
        intervalSeconds: config.intervalSeconds,
        lastRun: lastRunResult,
        settingsApplied: settingsApplied(handle),
    });
});

/**
 * POST /api/sync-status/run — trigger a sync now (client role only).
 */
router.post('/run', requireLoginMiddleware, async (_request, response) => {
    const config = readSyncConfig();
    if (!config.enabled || config.role !== 'client') {
        response.status(400).json({ error: 'sync not enabled for this role' });
        return;
    }
    const { runSyncOnce } = await import('../sync/index.js');
    const result = await runSyncOnce();
    const handle = _request.user?.handle ?? 'default-user';
    response.json({ result, settingsApplied: settingsApplied(handle) });
});

/**
 * GET /api/sync-status/conflicts — list conflict copies for the user.
 */
router.get('/conflicts', requireLoginMiddleware, async (request, response) => {
    const handle = request.user?.handle ?? 'default-user';
    const dir = path.join(globalThis.DATA_ROOT, handle, 'sync-conflicts');
    /** @type {{path: string, mtime: number, size: number}[]} */
    const conflicts = [];
    try {
        const walk = (rel) => {
            const abs = path.join(dir, rel);
            for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
                if (entry.isDirectory()) {
                    walk(path.join(rel, entry.name));
                } else if (entry.isFile() && entry.name.endsWith('.conflict')) {
                    const stat = fs.statSync(path.join(abs, entry.name));
                    conflicts.push({ path: path.join(rel, entry.name).replaceAll('\\', '/'), mtime: stat.mtimeMs, size: stat.size });
                }
            }
        };
        if (fs.existsSync(dir)) {
            walk('');
        }
    } catch { /* no conflicts dir */ }
    conflicts.sort((a, b) => b.mtime - a.mtime);
    response.json({ conflicts: conflicts.slice(0, 100) });
});

export { router };
