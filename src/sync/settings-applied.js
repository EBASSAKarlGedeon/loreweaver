// Loreweaver sync: remembers which settings.json bytes sync itself wrote on
// this device, so the browser can tell "sync replaced my settings" apart from
// "the browser just saved settings". Only the former may re-apply settings: a
// full re-apply re-runs the boot loader (API reconnect, preset re-selection),
// and doing that on the page's own saves made the API pill blink red and the
// regex-preset toast pop up without any reason (PITFALLS #58).
import fs from 'node:fs';
import path from 'node:path';

import { sync as writeFileAtomicSync } from 'write-file-atomic';

import { sha256Hex, syncStateDir } from './state.js';

/**
 * Absolute path of the per-handle marker file. It lives in the sync state dir
 * (`data/_sync`), which is never synced and never scanned.
 * @param {string} dataRoot Absolute data root
 * @param {string} handle User handle
 * @returns {string}
 */
export function settingsAppliedPath(dataRoot, handle) {
    return path.join(syncStateDir(dataRoot), `settings-applied-${handle}.json`);
}

/**
 * Record that sync wrote settings.json locally with these exact bytes.
 * Best effort: the marker only drives a UI convenience, so a failed write must
 * never fail the sync run that applied the settings.
 * @param {string} dataRoot Absolute data root
 * @param {string} handle User handle
 * @param {Buffer|string} content Settings bytes that were written
 * @param {number} [at] Timestamp (ms since epoch)
 * @returns {{hash: string, at: number}} The recorded marker
 */
export function recordSettingsApplied(dataRoot, handle, content, at = Date.now()) {
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(String(content));
    const marker = { hash: sha256Hex(buffer), at };
    try {
        fs.mkdirSync(syncStateDir(dataRoot), { recursive: true });
        writeFileAtomicSync(settingsAppliedPath(dataRoot, handle), JSON.stringify(marker, null, 2) + '\n', 'utf8');
    } catch { /* best effort; the UI just keeps its current settings */ }
    return marker;
}

/**
 * Read the marker of the settings.json bytes sync last applied on this device.
 * @param {string} dataRoot Absolute data root
 * @param {string} handle User handle
 * @returns {{hash: string, at: number}|null} null when sync never applied settings
 */
export function readSettingsApplied(dataRoot, handle) {
    try {
        const parsed = JSON.parse(fs.readFileSync(settingsAppliedPath(dataRoot, handle), 'utf8'));
        if (!parsed || typeof parsed.hash !== 'string' || !/^[0-9a-f]{64}$/.test(parsed.hash)) {
            return null;
        }
        return { hash: parsed.hash, at: Number(parsed.at) || 0 };
    } catch {
        return null;
    }
}
