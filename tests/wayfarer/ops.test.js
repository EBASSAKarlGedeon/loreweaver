import test from 'node:test';
import assert from 'node:assert/strict';

import { createCampaign } from '../../public/scripts/extensions/wayfarer/src/schema.js';
import { ensureEntity } from '../../public/scripts/extensions/wayfarer/src/entities.js';
import { saveTrackerDefinition } from '../../public/scripts/extensions/wayfarer/src/trackers.js';
import { applyOp, applyOps, chipLabel } from '../../public/scripts/extensions/wayfarer/src/ops.js';

function campaign() {
    return createCampaign({ heroName: 'Ashrith', title: 'The Ashen Crown', worldName: 'ReVardanis' });
}

const quote = { evidence: 'The wind turns cold.' };

test('scene.set writes known fields and advances the day', () => {
    const state = campaign();
    const result = applyOp(state, { op: 'scene.set', location: 'Broken Shrine', region: 'ReVardanis', time: 'dusk', weather: 'ashfall', situation: 'The road is watched.', advanceDay: true, ...quote }, { seq: 3 });
    assert.equal(result.ok, true);
    assert.equal(state.scene.location, 'Broken Shrine');
    assert.equal(state.scene.weather, 'ashfall');
    assert.equal(state.scene.day, 2);
    assert.match(result.chip.label, /Broken Shrine/);
});

test('evidence is required unless the write is manual', () => {
    const state = campaign();
    const refused = applyOp(state, { op: 'scene.set', location: 'Silent Gate' });
    assert.equal(refused.ok, false);
    assert.match(refused.error, /evidence quote required/);
    const manual = applyOp(state, { op: 'scene.set', location: 'Silent Gate' }, { manual: true });
    assert.equal(manual.ok, true);
    assert.equal(state.scene.location, 'Silent Gate');
});

test('hero.resource creates a resource at full value and clamps deltas', () => {
    const state = campaign();
    const result = applyOp(state, { op: 'hero.resource', key: 'focus', max: 5, ...quote }, { seq: 1 });
    assert.equal(result.ok, true);
    assert.deepEqual(state.hero.resources.focus, { label: 'FOCUS', cur: 5, max: 5 });
    const drop = applyOp(state, { op: 'hero.resource', key: 'focus', delta: -3, ...quote });
    assert.equal(state.hero.resources.focus.cur, 2);
    assert.equal(drop.chip.delta, -3);
    assert.equal(drop.chip.label, 'FOCUS 2/5');
    applyOp(state, { op: 'hero.resource', key: 'focus', delta: -99, ...quote });
    assert.equal(state.hero.resources.focus.cur, 0);
    applyOp(state, { op: 'hero.resource', key: 'focus', set: 99, ...quote });
    assert.equal(state.hero.resources.focus.cur, 5);
});

test('hero tier, level, stat, ability and condition update the sheet', () => {
    const state = campaign();
    assert.equal(applyOp(state, { op: 'hero.tier', to: 'Extra', ...quote }).ok, true);
    assert.equal(state.hero.tier, 'Extra');
    assert.equal(applyOp(state, { op: 'hero.tier', to: 'Legendary', ...quote }).ok, false);
    const level = applyOp(state, { op: 'hero.level', delta: 2, ...quote });
    assert.equal(level.ok, true);
    assert.equal(state.hero.level, 3);
    assert.equal(level.chip.delta, 2);
    const stat = applyOp(state, { op: 'hero.stat', key: 'might', delta: 2, ...quote });
    assert.equal(stat.ok, true);
    assert.equal(state.hero.stats.might, 2);
    assert.equal(stat.chip.delta, 2);
    assert.equal(applyOp(state, { op: 'hero.ability', name: 'Ash Step', text: 'Move without sound.', ...quote }).ok, true);
    assert.equal(state.hero.abilities.length, 1);
    const duplicate = applyOp(state, { op: 'hero.ability', name: 'ash step', ...quote });
    assert.equal(duplicate.ok, false);
    assert.match(duplicate.warning, /already known/);
    assert.equal(applyOp(state, { op: 'hero.condition', name: 'Bleeding', ...quote }).ok, true);
    assert.deepEqual(state.hero.conditions, ['Bleeding']);
    assert.equal(applyOp(state, { op: 'hero.condition', name: 'bleeding', remove: true, ...quote }).ok, true);
    assert.deepEqual(state.hero.conditions, []);
});

test('cast.meet names a person, but keeps a ritual monster nameless', () => {
    const state = campaign();
    state.world.ritualRequired = true;
    const person = applyOp(state, { op: 'cast.meet', designation: 'the warden', name: 'Corvin Vale', kind: 'npc', tier: 'Extra', ...quote }, { seq: 4 });
    assert.equal(person.ok, true);
    assert.equal(person.entity.name, 'Corvin Vale');
    assert.equal(state.present.includes(person.entity.id), true);
    const heroMeet = applyOp(state, { op: 'cast.meet', name: 'Ashrith', ...quote }, { seq: 5 });
    assert.equal(heroMeet.ok, true);
    assert.equal(heroMeet.chip, undefined);
    const monster = applyOp(state, { op: 'cast.meet', designation: 'the ash-hound', name: 'Varku', kind: 'creature', ...quote }, { seq: 5 });
    assert.equal(monster.ok, true);
    assert.equal(monster.entity.name, '');
    assert.equal(monster.entity.designation, 'the ash-hound');
});

test('cast.update and cast.leave change status and presence', () => {
    const state = campaign();
    const met = applyOp(state, { op: 'cast.meet', designation: 'the warden', name: 'Corvin Vale', ...quote }, { seq: 1 });
    assert.equal(applyOp(state, { op: 'cast.update', id: met.entity.id, notes: 'Keeps the old road.', status: 'present', level: 4, ...quote }).ok, true);
    assert.equal(met.entity.notes, 'Keeps the old road.');
    assert.equal(met.entity.level, 4);
    assert.equal(applyOp(state, { op: 'cast.leave', id: met.entity.id, ...quote }, { seq: 2 }).ok, true);
    assert.equal(met.entity.status, 'absent');
    assert.equal(state.present.includes(met.entity.id), false);
    assert.equal(applyOp(state, { op: 'cast.update', id: 'nobody', ...quote }).ok, false);
});

test('thread.open is idempotent and thread.resolve closes it', () => {
    const state = campaign();
    const first = applyOp(state, { op: 'thread.open', title: 'Find the ash-marked', kind: 'mystery', ...quote }, { seq: 2 });
    assert.equal(first.ok, true);
    const second = applyOp(state, { op: 'thread.open', title: 'find the ash-marked', ...quote }, { seq: 3 });
    assert.equal(second.ok, true);
    assert.match(second.chip.detail, /already open/);
    assert.equal(state.threads.length, 1);
    assert.equal(applyOp(state, { op: 'thread.resolve', id: first.thread.id, ...quote }, { seq: 6 }).ok, true);
    assert.equal(state.threads[0].status, 'resolved');
    assert.equal(state.threads[0].closedSeq, 6);
});

test('memory.add records witnesses, defaults to the hero and skips duplicates', () => {
    const state = campaign();
    const warden = applyOp(state, { op: 'cast.meet', designation: 'the warden', name: 'Corvin Vale', ...quote }, { seq: 1 });
    const memory = applyOp(state, { op: 'memory.add', text: 'The ash-marked cannot enter the shrine.', kind: 'secret', witnesses: ['Corvin Vale', 'hero'], quote: 'The ash-marked cannot enter.', ...quote }, { seq: 3 });
    assert.equal(memory.ok, true);
    assert.deepEqual(memory.memory.witnesses, [warden.entity.id, state.hero.id]);
    assert.equal(memory.memory.quote, 'The ash-marked cannot enter.');
    const owned = applyOp(state, { op: 'memory.add', text: 'Corvin remembers the bell.', owner: 'Corvin Vale', importance: 3, pinned: true, ...quote }, { seq: 4 });
    assert.equal(owned.memory.ownerId, warden.entity.id);
    assert.equal(owned.memory.importance, 3);
    assert.equal(owned.memory.pinned, true);
    const duplicate = applyOp(state, { op: 'memory.add', text: 'the ash-marked cannot enter the shrine.', ...quote });
    assert.equal(duplicate.ok, false);
    assert.match(duplicate.warning, /Duplicate/);
    const fallback = applyOp(state, { op: 'memory.add', text: 'A bell rang once.', ...quote });
    assert.deepEqual(fallback.memory.witnesses, [state.hero.id]);
});

test('cast.beat records off-screen life with a scene anchor', () => {
    const state = campaign();
    state.scene.day = 4;
    state.scene.time = 'dusk';
    state.scene.location = 'The shrine road';
    const met = applyOp(state, { op: 'cast.meet', designation: 'the warden', name: 'Corvin Vale', ...quote }, { seq: 2 });
    const result = applyOp(state, { op: 'cast.beat', id: met.entity.id, text: 'Corvin leaves for the archive.', goal: 'Find the missing page.', ...quote }, { seq: 3 });
    assert.equal(result.ok, true);
    assert.equal(met.entity.goal, 'Find the missing page.');
    assert.equal(met.entity.beats.length, 1);
    assert.equal(met.entity.beats[0].day, 4);
    assert.equal(met.entity.beats[0].time, 'dusk');
    assert.equal(met.entity.beats[0].location, 'The shrine road');
    assert.equal(applyOp(state, { op: 'cast.beat', id: met.entity.id, text: 'Gain 5 HP.', ...quote }).ok, false);
});

test('memory.archive hides a memory without deleting it', () => {
    const state = campaign();
    const memory = applyOp(state, { op: 'memory.add', text: 'The gate is barred.', ...quote });
    assert.equal(applyOp(state, { op: 'memory.archive', id: memory.memory.id, ...quote }).ok, true);
    assert.equal(memory.memory.archived, true);
    assert.equal(state.memory.length, 1);
});

test('map.pin defaults to the centre, clamps, and map.move repositions', () => {
    const state = campaign();
    const pin = applyOp(state, { op: 'map.pin', name: 'Broken Shrine', region: 'ReVardanis', ...quote });
    assert.equal(pin.ok, true);
    assert.equal(pin.pin.x, 50);
    assert.equal(pin.pin.y, 50);
    const off = applyOp(state, { op: 'map.pin', name: 'Edge', x: -10, y: 200, ...quote });
    assert.equal(off.pin.x, 0);
    assert.equal(off.pin.y, 100);
    assert.equal(applyOp(state, { op: 'map.move', id: pin.pin.id, x: 38, y: 62, ...quote }).ok, true);
    assert.equal(pin.pin.x, 38);
    assert.equal(pin.pin.y, 62);
});

test('applyOps caps memory, deduplicates identical ops and reports errors', () => {
    const state = campaign();
    const result = applyOps(state, [
        { op: 'memory.add', text: 'One.', ...quote },
        { op: 'memory.add', text: 'One.', ...quote },
        { op: 'memory.add', text: 'Two.', ...quote },
        { op: 'unknown.op', ...quote },
    ], { maxMemory: 1, seq: 2 });
    assert.equal(result.applied.length, 1);
    assert.equal(result.warnings.filter(w => /Memory cap/.test(w)).length, 1);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0], /Unknown op/);
    assert.equal(state.memory.length, 1);
});

test('applyOps ignores non-objects and respects the op limit', () => {
    const state = campaign();
    const ops = [null, 'x', ...Array.from({ length: 20 }, (_, i) => ({ op: 'memory.add', text: `Fact ${i}.`, ...quote }))];
    const result = applyOps(state, ops, { maxMemory: 50 });
    assert.equal(result.applied.length, 12);
    assert.equal(state.memory.length, 12);
    const limited = applyOps(campaign(), Array.from({ length: 20 }, (_, i) => ({ op: 'memory.add', text: `Fact ${i}.`, ...quote })), { maxMemory: 50 });
    assert.equal(limited.applied.length, 14);
});

test('cast tracker ops update an NPC and label the receipt with its owner', () => {
    const state = campaign();
    const npc = ensureEntity(state, { designation: 'the warden', name: 'Corvin Vale', seq: 1 });
    const drop = applyOp(state, { op: 'cast.resource', id: npc.id, key: 'hp', delta: -4, ...quote }, { seq: 2 });
    assert.equal(drop.ok, true);
    assert.equal(npc.resources.hp.cur, 96);
    assert.equal(drop.chip.label, 'Corvin Vale · HP 96/100');
    const stat = applyOp(state, { op: 'cast.stat', id: npc.id, key: 'wits', delta: 2, ...quote }, { seq: 2 });
    assert.equal(stat.ok, true);
    assert.equal(npc.stats.wits, 2);
    assert.equal(stat.chip.label, 'Corvin Vale · wits 2');
});

test('hero XP levels up and carries the remainder', () => {
    const state = campaign();
    state.hero.xp = 290;
    state.hero.xpMax = 300;
    const result = applyOp(state, { op: 'hero.xp', delta: 25, ...quote });
    assert.equal(result.ok, true);
    assert.equal(state.hero.level, 2);
    assert.equal(state.hero.xp, 15);
    assert.match(result.chip.label, /Level 2/);
});

test('a resource op resolves a display label to its stable tracker key', () => {
    const state = campaign();
    saveTrackerDefinition(state, { key: 'hp', label: 'Health', scope: 'both', start: 100, max: 100 });
    const result = applyOp(state, { op: 'hero.resource', key: 'Health', delta: -4, ...quote }, { seq: 2 });
    assert.equal(result.ok, true);
    assert.equal(state.hero.resources.hp.cur, 96);
    assert.equal(state.hero.resources.health, undefined);
    assert.equal(result.chip.label, 'Health 96/100');
});

test('tracker locks and caps bind the director but not the manual editor', () => {
    const state = campaign();
    saveTrackerDefinition(state, { key: 'focus', label: 'Focus', scope: 'hero', start: 10, max: 10, cap: 3 });
    const capped = applyOp(state, { op: 'hero.resource', key: 'focus', delta: -99, ...quote });
    assert.equal(capped.ok, true);
    assert.equal(state.hero.resources.focus.cur, 7);
    const widened = applyOp(state, { op: 'hero.resource', key: 'focus', max: 999, set: 9, ...quote });
    assert.equal(widened.ok, true);
    assert.equal(state.hero.resources.focus.max, 10);
    assert.equal(state.hero.resources.focus.cur, 9);
    saveTrackerDefinition(state, { key: 'focus', label: 'Focus', scope: 'hero', start: 10, max: 10, cap: 3, locked: true });
    assert.equal(applyOp(state, { op: 'hero.resource', key: 'focus', set: 4, ...quote }).ok, false);
    assert.equal(applyOp(state, { op: 'hero.resource', key: 'focus', set: 4, ...quote }, { manual: true }).ok, true);
    assert.equal(state.hero.resources.focus.cur, 4);
});

test('tracker scope blocks a resource op on the wrong kind of sheet', () => {
    const state = campaign();
    const npc = ensureEntity(state, { designation: 'the warden', seq: 1 });
    saveTrackerDefinition(state, { key: 'focus', label: 'Focus', scope: 'hero', start: 4, max: 4 });
    const result = applyOp(state, { op: 'cast.resource', id: npc.id, key: 'focus', delta: -1, ...quote }, { seq: 2 });
    assert.equal(result.ok, false);
    assert.match(result.error, /hero-only/);
    assert.equal(npc.resources.focus, undefined);
    assert.equal(state.hero.resources.focus.cur, 4);
});

test('an unlimited tracker keeps counting without a ceiling', () => {
    const state = campaign();
    saveTrackerDefinition(state, { key: 'momentum', label: 'Momentum', scope: 'hero', start: 12, max: 0, unlimited: true });
    const result = applyOp(state, { op: 'hero.resource', key: 'momentum', delta: 5, ...quote });
    assert.equal(result.ok, true);
    assert.equal(state.hero.resources.momentum.cur, 17);
    assert.equal(result.chip.label, 'Momentum 17');
});

test('chipLabel falls back to a safe label', () => {
    assert.equal(chipLabel({ label: 'HP 4/10' }), 'HP 4/10');
    assert.equal(chipLabel({ kind: 'scene' }), 'scene');
    assert.equal(chipLabel(null), 'Changed');
});
