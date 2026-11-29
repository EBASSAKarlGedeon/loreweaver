import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const extension = join(root, 'public', 'scripts', 'extensions', 'wayfarer');
const manifest = JSON.parse(readFileSync(join(extension, 'manifest.json'), 'utf8'));
const index = readFileSync(join(extension, 'index.js'), 'utf8');

test('Wayfarer manifest is a built-in extension with its assets', () => {
    assert.equal(manifest.display_name, 'Wayfarer');
    assert.equal(manifest.version, '0.1.0');
    assert.equal(manifest.loading_order, 50);
    assert.equal(manifest.minimum_client_version, '1.12.12');
    assert.equal(manifest.js, 'index.js');
    assert.equal(manifest.css, 'style.css');
    assert.deepEqual(manifest.dependencies, []);
    assert.ok(existsSync(join(extension, manifest.js)));
    assert.ok(existsSync(join(extension, manifest.css)));
});

test('controller uses ST events, metadata, injection and chat persistence', () => {
    assert.match(index, /SillyTavern\.getContext\(\)/);
    assert.match(index, /eventSource\.on\(/);
    assert.match(index, /chatMetadata/);
    assert.match(index, /setExtensionPrompt\(/);
    assert.match(index, /saveMetadata/);
    assert.match(index, /saveChat/);
    assert.match(index, /extra\?\.wayfarer|extra\.wayfarer/);
});

test('director transport is pinned to a non-streaming response and reasoning off', () => {
    assert.match(index, /extractData: false/);
    assert.match(index, /reasoning_effort: 'none'/);
    assert.match(index, /ConnectionManagerRequestService\.sendRequest/);
    assert.match(index, /directorProfileId/);
});

test('Wayfarer does not add a server endpoint or a network fetch', () => {
    assert.equal(/fetch\(/.test(index), false);
    assert.equal(/\/api\//.test(index), false);
});

test('every relative named import in the controller resolves to an export', () => {
    const pattern = /import\s*\{([^}]+)\}\s*from\s*'([^']+)'/g;
    for (const match of index.matchAll(pattern)) {
        const names = match[1].split(',').map(name => name.trim().split(/\s+as\s+/)[0]).filter(Boolean);
        if (!match[2].startsWith('.')) continue;
        const source = readFileSync(join(extension, match[2]), 'utf8');
        const exported = new Set([
            ...[...source.matchAll(/export\s+(?:async\s+)?(?:function|const|let|class)\s+([A-Za-z0-9_$]+)/g)].map(item => item[1]),
            ...[...source.matchAll(/export\s*\{([^}]+)\}/g)].flatMap(item => item[1].split(',').map(name => name.trim().split(/\s+as\s+/).pop())),
        ]);
        for (const name of names) {
            assert.ok(exported.has(name), `${match[2]} should export ${name}`);
        }
    }
});

test('debug surface exposes state without leaking secrets', () => {
    assert.match(index, /window\.Wayfarer =/);
    assert.match(index, /getState:/);
    assert.match(index, /open:/);
    assert.match(index, /adopt:/);
    assert.equal(/secrets\.json/.test(index), false);
});
