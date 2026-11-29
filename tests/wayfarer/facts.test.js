import test from 'node:test';
import assert from 'node:assert/strict';

import { createCampaign, normalizeState } from '../../public/scripts/extensions/wayfarer/src/schema.js';
import { ensureEntity } from '../../public/scripts/extensions/wayfarer/src/entities.js';
import { applyOps } from '../../public/scripts/extensions/wayfarer/src/ops.js';
import { buildInjection, stateDigest } from '../../public/scripts/extensions/wayfarer/src/snapshot.js';
import {
    activeFacts,
    addFact,
    expireFacts,
    factLines,
    ledgerFacts,
    normalizeLedger,
    pinFact,
    retireFact,
    updateFact,
    selectFacts,
} from '../../public/scripts/extensions/wayfarer/src/facts.js';

function campaign() {
    const state = createCampaign({ heroName: 'Ashrith', title: 'The Ashen Crown', worldName: 'ReVardanis' });
    state.seq = 4;
    return state;
}

test('a model fact needs evidence and keeps its source quote', () => {
    const state = campaign();
    const corvin = ensureEntity(state, { name: 'Corvin Vale', designation: 'the watcher', seq: 3 });
    const result = addFact(state, {
        type: 'relationship',
        text: 'Corvin owes Ashrith a debt he will not name.',
        importance: 4,
        durability: 'long',
        subjects: ['Corvin Vale', 'Ashrith'],
        triggers: ['debt', 'oath'],
        evidence: 'I owe you one, and I hate it.',
    }, { seq: 4, messageIndex: 8, source: 'director' });
    assert.equal(result.ok, true);
    assert.equal(result.fact.type, 'relationship');
    assert.equal(result.fact.importance, 4);
    assert.equal(result.fact.status, 'active');
    assert.equal(result.fact.source.quote, 'I owe you one, and I hate it.');
    assert.equal(result.fact.source.messageIndex, 8);
    assert.equal(result.fact.subjects[0].id, corvin.id);
    assert.deepEqual(result.fact.subjects.map(subject => subject.name), ['Corvin Vale', 'Ashrith']);
    assert.deepEqual(result.fact.triggers, ['debt', 'oath']);
});

test('secret facts remember who learned them', () => {
    const state = campaign();
    const corvin = ensureEntity(state, { name: 'Corvin Vale', seq: 3 });
    const fact = addFact(state, { type: 'secret', text: 'Corvin is the bell-thief.', knownBy: [corvin.id], evidence: 'He flinched.' }, { seq: 4 }).fact;
    assert.equal(fact.knownBy[0].id, corvin.id);
    assert.equal(fact.knownBy[0].name, 'Corvin Vale');
    const edited = updateFact(state, fact.id, { knownBy: [state.hero.id] });
    assert.equal(edited.fact.knownBy[0].id, state.hero.id);
});

test('facts reject game mechanics, duplicates and missing supersession targets', () => {
    const state = campaign();
    assert.equal(addFact(state, { text: 'The blow costs 4 HP.', evidence: 'The blow lands.' }).ok, false);
    const first = addFact(state, { text: 'The shrine bell is buried.', evidence: 'A bell below.' }, { seq: 4 });
    assert.equal(first.ok, true);
    const duplicate = addFact(state, { text: 'The shrine bell is buried.', evidence: 'A bell below.' }, { seq: 5 });
    assert.equal(duplicate.ok, false);
    assert.match(duplicate.warning, /Duplicate/);
    const missing = addFact(state, { text: 'A new bell.', supersedes: 'no such fact', evidence: 'Bell.' }, { seq: 5 });
    assert.equal(missing.ok, false);
    assert.match(missing.error, /not found/);
});

test('supersession retires the old fact and preserves the chain', () => {
    const state = campaign();
    const old = addFact(state, { text: 'The vault has two locks.', importance: 3, evidence: 'Two locks.' }, { seq: 2 }).fact;
    const next = addFact(state, { text: 'The vault has three locks.', importance: 5, supersedes: old.id, evidence: 'A third lock.' }, { seq: 6 }).fact;
    assert.equal(activeFacts(state).length, 1);
    assert.equal(next.validFrom, 6);
    assert.equal(old.status, 'retired');
    assert.equal(old.validTo, 6);
    assert.equal(old.supersededBy, next.id);
    assert.equal(selectFacts(state)[0].id, next.id);
});

test('pinning and retiring facts keep the ledger history', () => {
    const state = campaign();
    const first = addFact(state, { text: 'The oath is still binding.', evidence: 'The oath.' }, { seq: 3 }).fact;
    assert.equal(pinFact(state, first.id).fact.pinned, true);
    assert.equal(selectFacts(state)[0].id, first.id);
    const retired = retireFact(state, first.id, { seq: 9, reason: 'The oath was released.' });
    assert.equal(retired.ok, true);
    assert.equal(retired.fact.status, 'retired');
    assert.equal(retired.fact.validTo, 9);
    assert.equal(activeFacts(state).length, 0);
    assert.equal(ledgerFacts(state).length, 1);
});

test('scene-scoped facts expire after their window', () => {
    const state = campaign();
    const sceneFact = addFact(state, { text: 'The east door is barred.', durability: 'scene', evidence: 'Barred.' }, { seq: 2 }).fact;
    assert.equal(expireFacts(state, 8), 0);
    assert.equal(expireFacts(state, 12), 1);
    assert.equal(sceneFact.status, 'retired');
    assert.match(sceneFact.retiredReason, /scene passed/);
});

test('normalizeLedger keeps retired and active facts and caps subjects', () => {
    const ledger = normalizeLedger({
        facts: [
            { id: 'f1', type: 'place', text: 'The shrine is barred to the ash-marked.', importance: 5, subjects: [{ id: 'x', name: 'Broken Shrine' }, 'Ashrith'], triggers: ['shrine'] },
            { id: 'f2', type: 'secret', text: 'Corvin heard the bell.', status: 'retired', validFrom: 2, validTo: 6, retiredReason: 'The bell was answered.' },
            { id: 'f1', text: 'duplicate id' },
            { text: '' },
        ],
    });
    assert.equal(ledger.facts.length, 2);
    assert.equal(ledger.facts[0].status, 'active');
    assert.equal(ledger.facts[0].subjects.length, 2);
    assert.equal(ledger.facts[1].status, 'retired');
    assert.equal(ledger.facts[1].validTo, 6);
});

test('active facts are injected and retired facts are not', () => {
    const state = campaign();
    const active = addFact(state, { text: 'Corvin owes a debt.', type: 'relationship', importance: 5, evidence: 'A debt.' }, { seq: 3 }).fact;
    const retired = addFact(state, { text: 'The old road is closed.', type: 'place', evidence: 'Closed.' }, { seq: 3 }).fact;
    retireFact(state, retired.id, { seq: 5 });
    assert.equal(factLines(state).length, 2);
    const built = buildInjection(state, { budget: 10000 });
    assert.match(built.text, /LONG-TERM FACTS/);
    assert.match(built.text, /Corvin owes a debt/);
    assert.equal(built.text.includes('The old road is closed'), false);
    assert.equal(built.sections.some(section => section.id === 'facts'), true);
    assert.equal(stateDigest(state).facts[0].id, active.id);
    const tiny = buildInjection(state, { budget: 1 });
    assert.equal(tiny.dropped.includes('facts'), true);
    assert.ok(tiny.text.length <= 430);
});

test('applyOps caps fact writes per turn and accepts a director fact op', () => {
    const state = campaign();
    const result = applyOps(state, [
        { op: 'fact.add', text: 'The bell is below the shrine.', type: 'place', evidence: 'A bell below.' },
        { op: 'fact.add', text: 'Corvin knows the way down.', type: 'character', evidence: 'He knows.' },
    ], { seq: 4, messageIndex: 12, maxFacts: 1 });
    assert.equal(activeFacts(state).length, 1);
    assert.equal(result.chips[0].kind, 'fact');
    assert.match(result.warnings.join(' '), /Fact cap/);
});

test('normalizeState migrates a campaign without a ledger', () => {
    const state = createCampaign({ heroName: 'Ashrith' });
    delete state.ledger;
    const loaded = normalizeState(state);
    assert.deepEqual(loaded.ledger, { facts: [] });
});
