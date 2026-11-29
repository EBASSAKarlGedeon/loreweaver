import test from 'node:test';
import assert from 'node:assert/strict';

import { createCampaign } from '../../public/scripts/extensions/wayfarer/src/schema.js';
import { ensureEntity } from '../../public/scripts/extensions/wayfarer/src/entities.js';
import { addFact, retireFact, updateFact } from '../../public/scripts/extensions/wayfarer/src/facts.js';
import { atlasCounts, atlasEntries, worldIndex } from '../../public/scripts/extensions/wayfarer/src/atlas.js';

function campaign() {
    const state = createCampaign({ heroName: 'Ashrith', title: 'The Ashen Crown' });
    state.seq = 12;
    state.chronicle.scenes = [{ id: 's1', title: 'The Bell', summary: 'The floor opens.', location: 'Shrine', participants: [{ id: state.hero.id, name: 'Ashrith' }], closedSeq: 6, sourceTo: 18 }];
    state.memory.push({ id: 'm1', text: 'Ashrith heard the bell.', kind: 'event', witnesses: [state.hero.id], seq: 7, messageIndex: 20, source: 'director' });
    state.threads.push({ id: 't1', title: 'Find the bell', kind: 'quest', status: 'open', openedSeq: 4 });
    return state;
}

test('the atlas projects scenes, facts, memories and threads with source turns', () => {
    const state = campaign();
    const corvin = ensureEntity(state, { name: 'Corvin Vale', designation: 'the watcher', seq: 9 });
    addFact(state, { type: 'relationship', text: 'Corvin owes a debt.', subjects: [corvin.id], evidence: 'A debt.' }, { seq: 9, messageIndex: 24 });
    const entries = atlasEntries(state, { snapshots: [{ index: 4, seq: 4 }] });
    assert.equal(entries[0].kind, 'fact');
    assert.equal(entries[0].index, 24);
    const scene = entries.find(entry => entry.kind === 'scene');
    assert.equal(scene.index, 18);
    assert.equal(entries.find(entry => entry.kind === 'memory').index, 20);
    assert.equal(entries.find(entry => entry.kind === 'thread').index, 4);
    assert.equal(atlasEntries(state, { filter: 'scene' }).length, 1);
    assert.equal(atlasEntries(state, { filter: 'memory' }).length, 1);
    assert.equal(atlasEntries(state, { filter: 'world' })[0].kind, 'world');
});

test('secret facts stay behind the spoiler gate until revealed', () => {
    const state = campaign();
    addFact(state, { type: 'secret', text: 'Corvin is the bell-thief.', evidence: 'He flinched.' }, { seq: 10 });
    assert.equal(atlasEntries(state).some(entry => entry.summary.includes('bell-thief')), false);
    assert.equal(atlasEntries(state, { reveal: true }).some(entry => entry.summary.includes('bell-thief')), true);
    assert.equal(atlasCounts(state).facts, 1);
});

test('world index links subjects to cast and groups unnamed places', () => {
    const state = campaign();
    const corvin = ensureEntity(state, { name: 'Corvin Vale', seq: 9 });
    addFact(state, { type: 'character', text: 'Corvin keeps the key.', subjects: [corvin.id], evidence: 'The key.' }, { seq: 9 });
    addFact(state, { type: 'place', text: 'The shrine is barred.', subjects: ['Broken Shrine'], evidence: 'Barred.' }, { seq: 9 });
    addFact(state, { type: 'secret', text: 'Corvin took the bell.', knownBy: [corvin.id], evidence: 'He hid it.' }, { seq: 10 });
    const index = worldIndex(state);
    const entry = index.entities.find(entity => entity.id === corvin.id);
    assert.equal(entry.count, 1);
    assert.equal(entry.secretsKnown, 1);
    assert.equal(entry.facts[0].text, 'Corvin keeps the key.');
    assert.equal(index.places[0].name, 'Broken Shrine');
    assert.equal(index.places[0].count, 1);
});

test('retired facts remain visible in the atlas but not in the active count', () => {
    const state = campaign();
    const fact = addFact(state, { text: 'The old road is closed.', evidence: 'Closed.' }, { seq: 4 }).fact;
    retireFact(state, fact.id, { seq: 8 });
    const entry = atlasEntries(state, { filter: 'fact' }).find(item => item.factId === fact.id);
    assert.equal(entry.retired, true);
    assert.equal(atlasCounts(state).facts, 0);
});

test('a fact can be edited without losing its provenance, but not into mechanics', () => {
    const state = campaign();
    const corvin = ensureEntity(state, { name: 'Corvin Vale', seq: 9 });
    const fact = addFact(state, { text: 'Corvin owes a debt.', evidence: 'A debt.' }, { seq: 9, messageIndex: 22 }).fact;
    const edited = updateFact(state, fact.id, { text: 'Corvin owes a blood debt.', subjects: [corvin.id], importance: 5 });
    assert.equal(edited.ok, true);
    assert.equal(edited.fact.text, 'Corvin owes a blood debt.');
    assert.equal(edited.fact.importance, 5);
    assert.equal(edited.fact.source.messageIndex, 22);
    assert.equal(edited.fact.subjects[0].id, corvin.id);
    const rejected = updateFact(state, fact.id, { text: 'Corvin owes 3 HP.' });
    assert.equal(rejected.ok, false);
    assert.equal(updateFact(state, 'missing', { text: 'x' }).ok, false);
});

test('the atlas limit and empty filters stay bounded', () => {
    const state = campaign();
    for (let i = 0; i < 10; i++) addFact(state, { text: 'Fact number ' + i, evidence: 'Evidence ' + i }, { seq: i + 1 });
    assert.equal(atlasEntries(state, { limit: 5 }).length, 5);
    assert.deepEqual(atlasEntries(state, { filter: 'scene' }).map(entry => entry.title), ['The Bell']);
    const empty = createCampaign({ heroName: 'Nobody' });
    assert.equal(atlasEntries(empty).length >= 0, true);
    assert.equal(worldIndex(empty).entities.length, 1);
});
