import test from 'node:test';
import assert from 'node:assert/strict';

import { createCampaign, normalizeState } from '../../public/scripts/extensions/wayfarer/src/schema.js';
import { entryActive, loreLines, loreSummary, normalizeLore, normalizeLoreEntry, selectLore } from '../../public/scripts/extensions/wayfarer/src/lore.js';
import { buildInjection } from '../../public/scripts/extensions/wayfarer/src/snapshot.js';

function entry(overrides = {}) {
    return normalizeLoreEntry({ id: 'e1', title: 'The Ashen Gate', text: 'The gate opens only at dusk.', keys: ['ashen gate'], ...overrides });
}

test('lore entries normalize keys, constants and chance', () => {
    const raw = normalizeLoreEntry({ id: 'e2', comment: 'Salt Road', content: 'The road is watched.', key: 'salt road, watch', keysecondary: 'road', selective: true, constant: true, order: '7', probability: '40', useProbability: true, world: 'ReVardanis' });
    assert.equal(raw.title, 'Salt Road');
    assert.equal(raw.text, 'The road is watched.');
    assert.deepEqual(raw.keys, ['salt road', 'watch']);
    assert.deepEqual(raw.secondary, ['road']);
    assert.equal(raw.constant, true);
    assert.equal(raw.selective, true);
    assert.equal(raw.order, 7);
    assert.equal(raw.probability, 40);
    assert.equal(raw.source, 'ReVardanis');
});

test('entry activation respects constant, whole words, secondary keys and chance', () => {
    assert.equal(entryActive(entry({ constant: true }), 'nothing'), true);
    assert.equal(entryActive(entry({ disable: true }), 'the ashen gate'), false);
    assert.equal(entryActive(entry(), 'the ashen gate is closed'), true);
    assert.equal(entryActive(entry({ keys: ['ash'] }), 'the ashen gate'), false);
    assert.equal(entryActive(entry({ keys: ['ash'] }), 'ash falls'), true);
    assert.equal(entryActive(entry({ selective: true, secondary: ['dusk'] }), 'the ashen gate'), false);
    assert.equal(entryActive(entry({ selective: true, secondary: ['dusk'] }), 'the ashen gate at dusk'), true);
    assert.equal(entryActive(entry({ useProbability: true, probability: 0 }), 'the ashen gate'), false);
    assert.equal(entryActive(entry({ useProbability: true, probability: 100 }), 'the ashen gate'), true);
});

test('selectLore keeps only active entries and stops at the cap', () => {
    const state = createCampaign({ heroName: 'Ashrith' });
    const entries = [
        entry({ id: 'a', keys: ['ashen gate'] }),
        entry({ id: 'b', text: 'The shrine is barred.', keys: ['shrine'] }),
        entry({ id: 'c', text: 'Always true.', constant: true, keys: [] }),
    ];
    const selected = selectLore(state, entries, { transcript: 'We reach the ashen gate.', limit: 2 });
    assert.equal(selected.length, 2);
    assert.deepEqual(selected.map(item => item.id), ['c', 'a']);
});

test('loreLines is bounded and names the source rule', () => {
    const state = createCampaign({ heroName: 'Ashrith' });
    state.lore.entries = [entry({ constant: true })];
    const lines = loreLines(state);
    assert.match(lines[0], /LORE/);
    assert.match(lines[1], /The Ashen Gate/);
    assert.equal(loreSummary(state).count, 1);
});

test('buildInjection includes active lore after the present cast', () => {
    const state = createCampaign({ heroName: 'Ashrith' });
    state.scene.location = 'The Ashen Gate';
    state.lore.entries = [entry({ constant: true })];
    const { text } = buildInjection(state);
    assert.match(text, /LORE \(setting reference/);
    assert.match(text, /The gate opens only at dusk/);
});

test('normalizeState migrates and caps a lore cache', () => {
    const state = createCampaign({ heroName: 'Ashrith' });
    delete state.lore;
    state.lore = normalizeLore({ entries: Array.from({ length: 20 }, (_, index) => ({ title: `L${index}`, text: 'x' })) });
    assert.equal(normalizeState(state).lore.entries.length, 12);
});
