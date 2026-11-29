import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
    readSettingsApplied,
    recordSettingsApplied,
    settingsAppliedPath,
} from '../../src/sync/settings-applied.js';
import { sha256Hex } from '../../src/sync/state.js';
import { decideSettingsReapply } from '../../public/scripts/sync-applied-settings.js';

const HANDLE = 'default-user';
const mkTmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lw-applied-'));

describe('settings-applied marker', () => {
    /** @type {string} */
    let tmpDir;

    beforeEach(() => {
        tmpDir = mkTmp();
    });

    afterEach(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    test('records the hash of the bytes sync wrote, not of the file on disk', () => {
        const written = Buffer.from('{"a":1}');
        const marker = recordSettingsApplied(tmpDir, HANDLE, written, 1700000000000);
        expect(marker.hash).toBe(sha256Hex(written));
        expect(marker.at).toBe(1700000000000);
        expect(readSettingsApplied(tmpDir, HANDLE)).toEqual(marker);

        // A browser save changes settings.json but must not move the marker.
        fs.mkdirSync(path.join(tmpDir, HANDLE), { recursive: true });
        fs.writeFileSync(path.join(tmpDir, HANDLE, 'settings.json'), '{"a":2}');
        expect(readSettingsApplied(tmpDir, HANDLE).hash).toBe(marker.hash);
    });

    test('answers null when sync never applied settings', () => {
        expect(readSettingsApplied(tmpDir, HANDLE)).toBeNull();
    });

    test('answers null for a corrupt or foreign marker file', () => {
        fs.mkdirSync(path.dirname(settingsAppliedPath(tmpDir, HANDLE)), { recursive: true });
        fs.writeFileSync(settingsAppliedPath(tmpDir, HANDLE), 'not json');
        expect(readSettingsApplied(tmpDir, HANDLE)).toBeNull();
        fs.writeFileSync(settingsAppliedPath(tmpDir, HANDLE), JSON.stringify({ hash: 'nope', at: 1 }));
        expect(readSettingsApplied(tmpDir, HANDLE)).toBeNull();
    });
});

describe('settings re-apply decision', () => {
    const marker = (hash, at) => ({ hash, at });
    const pageLoadedAt = 1000;
    const decide = (over) => decideSettingsReapply({
        applied: null,
        appliedHash: null,
        pageLoadedAt,
        reloading: false,
        generating: false,
        ...over,
    });

    test('never applies when sync did not write settings', () => {
        expect(decide({ applied: null })).toBe('no');
        expect(decide({ applied: { at: 2000 } })).toBe('no');
    });

    test('first status of a page load only applies sync writes that came after it', () => {
        // Sync applied settings before this page loaded them: already current.
        expect(decide({ applied: marker('a'.repeat(64), 500) })).toBe('no');
        // Sync replaced settings while the page was booting: re-apply.
        expect(decide({ applied: marker('b'.repeat(64), 1500) })).toBe('apply');
    });

    test('a browser save (file hash change, same marker) never re-applies', () => {
        const applied = marker('c'.repeat(64), 900);
        expect(decide({ applied, appliedHash: applied.hash })).toBe('no');
    });

    test('a new sync write re-applies once, then the marker is the baseline', () => {
        const applied = marker('d'.repeat(64), 2000);
        expect(decide({ applied, appliedHash: 'e'.repeat(64) })).toBe('apply');
        expect(decide({ applied, appliedHash: applied.hash })).toBe('no');
    });

    test('an active generation defers the re-apply instead of dropping it', () => {
        const applied = marker('f'.repeat(64), 2000);
        expect(decide({ applied, appliedHash: 'a'.repeat(64), generating: true })).toBe('later');
        // Same baseline, generation finished: the change is still applied.
        expect(decide({ applied, appliedHash: 'a'.repeat(64) })).toBe('apply');
    });

    test('a re-apply in flight is not started twice', () => {
        const applied = marker('0'.repeat(64), 2000);
        expect(decide({ applied, appliedHash: '1'.repeat(64), reloading: true })).toBe('no');
    });
});
