import test from 'node:test';
import assert from 'node:assert/strict';

import { createCampaign } from '../../public/scripts/extensions/wayfarer/src/schema.js';
import { allEntities, displayName, ensureEntity, entityAvatar, findEntity, grantName, mergeEntities, presentEntities, refKey } from '../../public/scripts/extensions/wayfarer/src/entities.js';

function campaign() {
    return createCampaign({ heroName: 'Ashrith', title: 'The Ashen Crown', worldName: 'ReVardanis' });
}

test('displayName prefers the earned name, then designation', () => {
    assert.equal(displayName({ name: 'Corvin Vale', designation: 'the warden' }), 'Corvin Vale');
    assert.equal(displayName({ name: '', designation: 'the warden' }), 'the warden');
    assert.equal(displayName(null), 'Unnamed');
});

test('refKey normalises case and whitespace', () => {
    assert.equal(refKey('  Corvin VALE  '), 'corvin vale');
    assert.equal(refKey(undefined), '');
});

test('findEntity resolves hero, name, designation and alias', () => {
    const state = campaign();
    const corvin = ensureEntity(state, { designation: 'the warden', name: 'Corvin Vale', seq: 2 });
    corvin.aliases = ['the grey warden', 'CV'];
    assert.equal(findEntity(state, 'hero'), state.hero);
    assert.equal(findEntity(state, 'protagonist'), state.hero);
    assert.equal(findEntity(state, 'Ashrith'), state.hero);
    assert.equal(findEntity(state, 'Corvin Vale'), corvin);
    assert.equal(findEntity(state, 'the grey warden'), corvin);
    assert.equal(findEntity(state, 'nobody'), null);
});

test('ensureEntity reuses an existing entity and records first/last sequence', () => {
    const state = campaign();
    const first = ensureEntity(state, { designation: 'the warden', name: 'Corvin Vale', seq: 3 });
    const again = ensureEntity(state, { designation: 'Corvin Vale', seq: 9 });
    assert.equal(again.id, first.id);
    assert.equal(Object.keys(state.cast).length, 1);
    assert.equal(first.firstSeq, 3);
});

test('grantName records the old name in aliases and history', () => {
    const state = campaign();
    const entity = ensureEntity(state, { designation: 'the warden', name: '', seq: 1 });
    const result = grantName(state, { entity: entity.id, name: 'Corvin Vale', aliases: ['Corvin'], titles: ['Warden of the Road'], evidence: '\'Corvin Vale,\' he says.' }, { seq: 4 });
    assert.equal(result.ok, true);
    assert.equal(entity.name, 'Corvin Vale');
    assert.deepEqual(entity.aliases, ['Corvin']);
    assert.deepEqual(entity.titles, ['Warden of the Road']);
    assert.equal(entity.names.at(-1).name, 'Corvin Vale');
    assert.equal(entity.lastSeq, 4);
});

test('grantName creates a shell when a name arrives with a new character', () => {
    const state = campaign();
    const result = grantName(state, { entity: 'the hooded warden', name: 'Corvin Vale', evidence: '\'Corvin Vale,\' he says.' }, { seq: 2 });
    assert.equal(result.ok, true);
    assert.equal(result.entity.name, 'Corvin Vale');
    assert.equal(result.entity.designation, 'the hooded warden');
    assert.equal(state.present.includes(result.entity.id), true);
});

test('grantName requires evidence', () => {
    const state = campaign();
    const entity = ensureEntity(state, { designation: 'the warden', seq: 1 });
    const result = grantName(state, { entity: entity.id, name: 'Corvin Vale' });
    assert.equal(result.ok, false);
    assert.match(result.error, /evidence required/);
    assert.equal(entity.name, '');
});

test('grantName gates ritual monster names behind a proposal', () => {
    const state = campaign();
    state.world.ritualRequired = true;
    const hound = ensureEntity(state, { designation: 'the ash-hound', kind: 'creature', seq: 1 });
    const result = grantName(state, { entity: hound.id, name: 'Varku', being: 'monster', evidence: 'The ash-hound answers to Varku.' }, { seq: 3 });
    assert.equal(result.ok, false);
    assert.match(result.warning, /Ritual/);
    assert.equal(hound.name, '');
    assert.equal(state.proposals.length, 1);
    assert.equal(state.proposals[0].name, 'Varku');
});

test('grantName allows a ritual monster name with explicit ritual evidence', () => {
    const state = campaign();
    state.world.ritualRequired = true;
    const hound = ensureEntity(state, { designation: 'the ash-hound', kind: 'creature', seq: 1 });
    const result = grantName(state, { entity: hound.id, name: 'Varku', being: 'monster', ritual: true, evidence: 'Ashrith names it Varku at the shrine.' }, { seq: 3 });
    assert.equal(result.ok, true);
    assert.equal(hound.name, 'Varku');
});

test('grantName turns a name collision into a merge proposal', () => {
    const state = campaign();
    const corvin = ensureEntity(state, { designation: 'the warden', name: 'Corvin Vale', seq: 1 });
    const stranger = ensureEntity(state, { designation: 'the stranger', seq: 1 });
    const result = grantName(state, { entity: stranger.id, name: 'Corvin Vale', evidence: '\'I am Corvin Vale.\'' }, { seq: 2 });
    assert.equal(result.ok, false);
    assert.match(result.warning, /merge/i);
    assert.equal(stranger.name, '');
    assert.equal(state.proposals.at(-1).targetId, corvin.id);
});

test('mergeEntities folds aliases, notes, presence and refuses the hero', () => {
    const state = campaign();
    const a = ensureEntity(state, { designation: 'the warden', name: 'Corvin', notes: 'keeps the road', seq: 1 });
    const b = ensureEntity(state, { designation: 'the grey man', notes: 'spear', seq: 2 });
    state.present.push(b.id);
    const result = mergeEntities(state, b.id, a.id);
    assert.equal(result.ok, true);
    assert.equal(state.cast[b.id], undefined);
    assert.equal(state.present.includes(b.id), false);
    assert.equal(a.notes.includes('spear'), true);
    assert.equal(a.aliases.includes('the grey man'), true);
    assert.equal(mergeEntities(state, a.id, a.id).ok, false);
    assert.equal(mergeEntities(state, state.hero.id, a.id).ok, false);
});

test('presentEntities follows presence order and ignores stale ids', () => {
    const state = campaign();
    const npc = ensureEntity(state, { designation: 'the warden', seq: 1 });
    state.present = [npc.id, 'missing', state.hero.id];
    assert.deepEqual(presentEntities(state).map(displayName), ['the warden', 'Ashrith']);
    assert.equal(allEntities(state).length, 2);
});

test('entityAvatar prefers the entity image and accepts a fallback', () => {
    assert.equal(entityAvatar({ avatar: 'corvin.png' }, 'fallback.png'), 'corvin.png');
    assert.equal(entityAvatar({}, 'fallback.png'), 'fallback.png');
});
