import test from 'node:test';
import assert from 'node:assert/strict';

import { createCampaign, normalizeState } from '../../public/scripts/extensions/wayfarer/src/schema.js';
import { ensureEntity } from '../../public/scripts/extensions/wayfarer/src/entities.js';
import {
    addEntityTracker,
    defaultTrackerDefinitions,
    removeTrackerDefinition,
    saveTrackerDefinition,
    seedEntityTrackers,
    trackerDef,
    visibleTrackers,
} from '../../public/scripts/extensions/wayfarer/src/trackers.js';

function campaign() {
    return createCampaign({ heroName: 'Ashrith', title: 'The Ashen Crown', worldName: 'ReVardanis' });
}

test('default trackers put HP on everyone and template resources on the hero', () => {
    const defs = defaultTrackerDefinitions('tier');
    assert.equal(defs.find(def => def.key === 'hp').scope, 'both');
    assert.equal(defs.find(def => def.key === 'mp').scope, 'hero');
    const state = campaign();
    const npc = ensureEntity(state, { designation: 'the warden', seq: 1 });
    assert.equal(npc.resources.hp.cur, 100);
    assert.equal(npc.resources.mp, undefined);
    seedEntityTrackers(state, npc);
    assert.equal(npc.resources.mp, undefined);
});

test('narrowing scope removes the tracker from out-of-scope sheets', () => {
    const state = campaign();
    const npc = ensureEntity(state, { designation: 'the warden', seq: 1 });
    saveTrackerDefinition(state, { key: 'focus', label: 'Focus', scope: 'both', start: 3, max: 3 });
    assert.equal(npc.resources.focus.cur, 3);
    saveTrackerDefinition(state, { key: 'focus', label: 'Focus', scope: 'hero', start: 3, max: 3 });
    assert.equal(npc.resources.focus, undefined);
    assert.equal(state.hero.resources.focus.cur, 3);
    saveTrackerDefinition(state, { key: 'focus', label: 'Focus', scope: 'both', start: 3, max: 3 });
    assert.equal(npc.resources.focus.cur, 3);
});

test('an NPC-only template tracker is not revived on the hero by normalization', () => {
    const state = campaign();
    const npc = ensureEntity(state, { designation: 'the warden', seq: 1 });
    saveTrackerDefinition(state, { key: 'hp', label: 'HP', scope: 'npc', start: 20, max: 20 });
    assert.equal(state.hero.resources.hp, undefined);
    assert.equal(npc.resources.hp.cur, 20);
    const normalized = normalizeState(state);
    assert.equal(normalized.hero.resources.hp, undefined);
    assert.equal(Object.values(normalized.cast)[0].resources.hp.cur, 20);
});

test('editing a definition keeps its place in the table', () => {
    const state = campaign();
    const before = state.world.trackers.map(def => def.key);
    saveTrackerDefinition(state, { key: 'hp', label: 'Health', scope: 'both', start: 100, max: 100 });
    assert.deepEqual(state.world.trackers.map(def => def.key), before);
    assert.equal(state.world.trackers[0].label, 'Health');
});

test('world tracker definitions seed existing and future cast retroactively', () => {
    const state = campaign();
    const npc = ensureEntity(state, { designation: 'the warden', seq: 1 });
    saveTrackerDefinition(state, { key: 'resolve', label: 'Resolve', scope: 'both', start: 6, max: 6 });
    assert.equal(npc.resources.resolve.cur, 6);
    const later = ensureEntity(state, { designation: 'the ferryman', seq: 2 });
    assert.equal(later.resources.resolve.cur, 6);
    assert.equal(trackerDef(state, 'resolve').scope, 'both');
});

test('a tracker added to one NPC stays local and survives normalisation', () => {
    const state = campaign();
    const npc = ensureEntity(state, { designation: 'the warden', seq: 1 });
    addEntityTracker(state, npc, { key: 'sanity', label: 'Sanity', start: 9, max: 9 });
    assert.equal(trackerDef(state, 'sanity'), null);
    assert.equal(npc.resources.sanity.cur, 9);
    const normalized = normalizeState(state);
    const kept = Object.values(normalized.cast).find(entity => entity.designation === 'the warden');
    assert.equal(kept.resources.sanity.cur, 9);
    assert.equal(trackerDef(normalized, 'sanity'), null);
});

test('adding an existing tracker does not overwrite its current value', () => {
    const state = campaign();
    state.hero.resources.hp.cur = 74;
    const result = addEntityTracker(state, state.hero, { key: 'hp', label: 'HP', start: 100, max: 100 });
    assert.match(result.error, /already on this sheet/);
    assert.equal(state.hero.resources.hp.cur, 74);
});

test('a legacy hero HP becomes the shared HP tracker on normalization', () => {
    const state = campaign();
    const npc = ensureEntity(state, { designation: 'the warden', seq: 1 });
    state.world.trackers = [];
    delete npc.resources.hp;
    const normalized = normalizeState(state);
    assert.equal(trackerDef(normalized, 'hp').scope, 'both');
    assert.equal(Object.values(normalized.cast)[0].resources.hp.cur, 100);
});

test('a local tracker cannot take a key reserved for another scope', () => {
    const state = campaign();
    const npc = ensureEntity(state, { designation: 'the warden', seq: 1 });
    saveTrackerDefinition(state, { key: 'focus', label: 'Focus', scope: 'hero', start: 4, max: 4 });
    const result = addEntityTracker(state, npc, { key: 'focus', label: 'Focus', start: 2, max: 2 });
    assert.match(result.error, /hero-only/);
    assert.equal(npc.resources.focus, undefined);
    assert.equal(state.hero.resources.focus.cur, 4);
});

test('removing a definition opts entities out so normalisation does not resurrect it', () => {
    const state = campaign();
    const npc = ensureEntity(state, { designation: 'the warden', seq: 1 });
    removeTrackerDefinition(state, 'hp');
    assert.equal(state.hero.resources.hp, undefined);
    assert.equal(npc.resources.hp, undefined);
    const normalized = normalizeState(state);
    assert.equal(normalized.hero.resources.hp, undefined);
    assert.equal(Object.values(normalized.cast)[0].resources.hp, undefined);
    saveTrackerDefinition(normalized, { key: 'hp', label: 'HP', scope: 'both', start: 100, max: 100 });
    assert.equal(normalized.hero.resources.hp.cur, 100);
    assert.equal(Object.values(normalized.cast)[0].resources.hp.cur, 100);
});

test('visibility and header flags filter what the sheet and HUD show', () => {
    const state = campaign();
    saveTrackerDefinition(state, { key: 'focus', label: 'Focus', scope: 'hero', start: 4, max: 4, visible: false, header: true });
    assert.equal(visibleTrackers(state, state.hero).some(item => item.key === 'focus'), false);
    assert.equal(visibleTrackers(state, state.hero, { includeHidden: true }).some(item => item.key === 'focus'), true);
    assert.equal(visibleTrackers(state, state.hero, { headerOnly: true }).some(item => item.key === 'focus'), true);
});

test('turning unlimited off restores the stored maximum', () => {
    const state = campaign();
    saveTrackerDefinition(state, { key: 'focus', label: 'Focus', start: 4, max: 4, unlimited: true });
    state.hero.resources.focus.cur = 9;
    assert.equal(state.hero.resources.focus.unlimited, true);
    saveTrackerDefinition(state, { key: 'focus', label: 'Focus', start: 4, max: 4, unlimited: false });
    assert.equal(state.hero.resources.focus.unlimited, undefined);
    assert.equal(state.hero.resources.focus.cur, 4);
});
