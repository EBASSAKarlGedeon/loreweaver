import { describe, expect, test } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    isChatPath, splitChatLines, joinChatLines, chatPrefixMerge, planMerge,
    mergeSettingsBuffers, SETTINGS_PATH,
} from '../../src/sync/core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(__dirname, '..', '..', 'src', 'sync');

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);
const chat = (header, ...messages) => enc([header, ...messages].join('\n') + '\n');
const META = '{"chat_metadata":{"integrity":"x"}}';
const MSG = (i) => JSON.stringify({ name: 'A', mes: `m${i}`, is_user: false });

describe('portable sync core', () => {
    test('core modules import no Node built-ins and use no Buffer', () => {
        for (const file of ['core.js', 'merge.js', 'settings-merge.js']) {
            const source = fs.readFileSync(path.join(srcDir, file), 'utf-8');
            expect({ file, node: /from\s+['"]node:/.test(source) }).toEqual({ file, node: false });
            expect({ file, require: /\brequire\s*\(/.test(source) }).toEqual({ file, require: false });
            expect({ file, buffer: /\bBuffer\s*\./.test(source) }).toEqual({ file, buffer: false });
        }
    });

    test('chat merge works on plain Uint8Array and preserves UTF-8', () => {
        const local = chat(META, MSG(0), MSG(1));
        const hub = chat(META, MSG(0), MSG(1), JSON.stringify({ name: 'A', mes: 'héllo 🌍', is_user: false }));
        const plan = chatPrefixMerge(local, hub);
        expect(plan.winner).toBe('hub');
        expect(Buffer.isBuffer(plan.content)).toBe(false);
        expect(dec(plan.content)).toContain('héllo 🌍');
    });

    test('split/join round-trip is byte-identical for well-formed chats', () => {
        const original = chat(META, MSG(0), MSG(1));
        const { header, messages } = splitChatLines(original);
        expect(header).toBe(META);
        expect(joinChatLines(header, messages)).toEqual(original);
    });

    test('planMerge falls back to hub on diverged chats and to local on delete-vs-edit', () => {
        expect(isChatPath('chats/a/chat.jsonl')).toBe(true);
        const diverged = planMerge('chats/a/chat.jsonl', chat(META, MSG(0)), chat(META, MSG(1)));
        expect(diverged.action).toBe('hub');
        const localWins = planMerge('chats/a/chat.jsonl', enc('edit'), null);
        expect(localWins.action).toBe('local');
        expect(planMerge('chats/a/chat.jsonl', null, null).action).toBe('manual');
    });
});

describe('portable settings merge', () => {
    test('3-way merge returns a Uint8Array with per-key results', () => {
        const base = enc(JSON.stringify({ a: 1, b: 1 }));
        const local = enc(JSON.stringify({ a: 2, b: 1 }));
        const hub = enc(JSON.stringify({ a: 1, b: 2 }));
        const merged = mergeSettingsBuffers(base, local, hub);
        expect(merged.ok).toBe(true);
        expect(Buffer.isBuffer(merged.content)).toBe(false);
        expect(JSON.parse(dec(merged.content))).toEqual({ a: 2, b: 2 });
        expect(SETTINGS_PATH).toBe('settings.json');
    });
});
