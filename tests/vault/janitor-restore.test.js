import { describe, test, expect } from '@jest/globals';
import { restoreJanitorAccount } from '../../src/endpoints/weavers-vault-janitor-capture.js';

const LOOPBACK = 'http://127.0.0.1:8123/v1/chat/completions';

/**
 * A fake `VaultBrowser` that answers the capture module's `apiCall` expressions
 * against an in-memory api-settings payload.
 */
function fakeBrowser(initial, { failGetAfter = Infinity, failStatus = 500 } = {}) {
    const state = JSON.parse(JSON.stringify(initial));
    const calls = [];
    let gets = 0;
    return {
        state,
        calls,
        async evaluateInPage(expression) {
            const method = JSON.parse(/const options = \{ method: ("(?:[^"\\]|\\.)*")/.exec(expression)[1]);
            const url = JSON.parse(/await fetch\(("(?:[^"\\]|\\.)*"), options\)/.exec(expression)[1]);
            const bodyMatch = /options\.body = ("(?:[^"\\]|\\.)*");/.exec(expression);
            const body = bodyMatch ? JSON.parse(JSON.parse(bodyMatch[1])) : null;
            calls.push({ method, url, body });

            if (url.endsWith('/api-settings') && method === 'GET') {
                gets += 1;
                if (gets > failGetAfter) return { status: failStatus, body: '{"message":"error"}' };
                return { status: 200, body: JSON.stringify(state) };
            }
            if (url.endsWith('/api-settings') && method === 'PATCH') {
                Object.assign(state.settings, body);
                return { status: 200, body: '{}' };
            }
            const presetMatch = /\/proxy-configs\/([^/]+)$/.exec(url);
            if (presetMatch && method === 'DELETE') {
                state.proxy_configs = state.proxy_configs.filter(preset => preset.id !== presetMatch[1]);
                return { status: 200, body: '{}' };
            }
            return { status: 404, body: '{}' };
        },
    };
}

function captureState({ selected, source = 'proxy', contextLength = 0, presets }) {
    return {
        proxy_configs: presets ?? [
            { id: 'real', api_url: 'https://openrouter.ai/api/v1/chat/completions' },
            { id: 'stray-one', api_url: LOOPBACK },
            { id: 'stray-two', api_url: 'http://127.0.0.1:9000/v1/chat/completions' },
        ],
        settings: {
            selected_proxy_config_id: selected,
            source,
            generation_settings: { temperature: 1, context_length: contextLength },
        },
    };
}

describe('restoreJanitorAccount', () => {
    test('deletes every leftover capture preset, not only the one in the state file', async () => {
        const browser = fakeBrowser(captureState({ selected: 'stray-one' }));
        const snapshot = {
            takenAt: '2026-12-16T18:38:34.115Z',
            selectedProxyConfigId: null,
            source: 'janitor',
            generationSettings: { context_length: 4096 },
            contextLength: 4096,
            hadOwnPresets: false,
            presetIds: [],
        };
        const result = await restoreJanitorAccount(browser, snapshot, {
            presetId: 'stray-one',
            authHeaders: {},
            logger: {},
        });
        expect(result.restored).toBe(true);
        expect(result.problems).toEqual([]);
        expect(browser.state.proxy_configs.map(preset => preset.id)).toEqual(['real']);
        const deletes = browser.calls.filter(call => call.method === 'DELETE').map(call => call.url);
        expect(deletes.some(url => url.endsWith('/stray-one'))).toBe(true);
        expect(deletes.some(url => url.endsWith('/stray-two'))).toBe(true);
    });

    test('cleans up an orphan capture preset when no snapshot survived', async () => {
        const browser = fakeBrowser(captureState({ selected: 'stray-one' }));
        const result = await restoreJanitorAccount(browser, null, {
            presetId: null,
            authHeaders: {},
            logger: {},
        });
        expect(result.restored).toBe(true);
        expect(browser.state.proxy_configs.map(preset => preset.id)).toEqual(['real']);
        expect(browser.state.settings.selected_proxy_config_id).toBeNull();
        expect(browser.state.settings.source).toBe('janitor');
        expect(browser.state.settings.generation_settings.context_length).toBe(4096);
    });

    test('keeps a real provider selection when no snapshot survived', async () => {
        const browser = fakeBrowser(captureState({ selected: 'real' }));
        const result = await restoreJanitorAccount(browser, null, {
            presetId: null,
            authHeaders: {},
            logger: {},
        });
        expect(result.restored).toBe(true);
        expect(browser.state.settings.selected_proxy_config_id).toBe('real');
        expect(browser.state.settings.source).toBe('proxy');
        expect(browser.state.settings.generation_settings.context_length).toBe(4096);
        expect(browser.state.proxy_configs.map(preset => preset.id)).toEqual(['real']);
    });

    test('a failed verify read is a problem, not a phantom diff of nulls', async () => {
        const browser = fakeBrowser(captureState({ selected: 'stray-one' }), { failGetAfter: 1 });
        const snapshot = {
            takenAt: '2026-12-16T18:38:34.115Z',
            selectedProxyConfigId: null,
            source: 'janitor',
            generationSettings: { context_length: 4096 },
            contextLength: 4096,
            hadOwnPresets: false,
            presetIds: [],
        };
        const result = await restoreJanitorAccount(browser, snapshot, {
            presetId: 'stray-one',
            authHeaders: {},
            logger: {},
        });
        expect(result.restored).toBe(false);
        expect(result.problems).toContain('verify (HTTP 500)');
        expect(result.diff).toEqual([]);
    });
});
