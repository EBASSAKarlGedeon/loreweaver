import test from 'node:test';
import assert from 'node:assert/strict';

import { createCampaign } from '../../public/scripts/extensions/wayfarer/src/schema.js';
import { applyOp } from '../../public/scripts/extensions/wayfarer/src/ops.js';
import { buildInjection, findWitness, stateDigest, threadPressure, THREAD_DUE_TURNS } from '../../public/scripts/extensions/wayfarer/src/snapshot.js';

function populated() {
    const state = createCampaign({ heroName: 'Ashrith', title: 'The Ashen Crown', worldName: 'ReVardanis' });
    state.world.ritualRequired = true;
    state.scene = { location: 'Broken Shrine', region: 'ReVardanis', time: 'dusk', weather: 'ashfall', situation: 'The road is watched.', day: 3 };
    state.hero.tier = 'Extra';
    state.hero.level = 4;
    state.hero.abilities = [{ id: 'ab1', name: 'Ash Step', text: 'Move without sound.' }];
    state.hero.conditions = ['Bleeding'];
    const warden = applyOp(state, { op: 'cast.meet', designation: 'the warden', name: 'Corvin Vale', tier: 'Extra', evidence: 'the warden' }, { seq: 1 }).entity;
    state.cast[warden.id] = warden;
    applyOp(state, { op: 'thread.open', title: 'Find the key to the shrine', kind: 'mystery', evidence: 'find the key' }, { seq: 2 });
    applyOp(state, { op: 'thread.open', title: 'A closed debt', evidence: 'debt' }, { seq: 2 });
    state.threads[1].status = 'resolved';
    applyOp(state, { op: 'memory.add', text: 'The shrine is barred to the ash-marked.', witnesses: ['Corvin Vale'], evidence: 'barred' }, { seq: 3 });
    applyOp(state, { op: 'memory.add', text: 'An old memory.', evidence: 'old' }, { seq: 3 });
    state.memory[1].archived = true;
    state.journal.push({ seq: 3, at: new Date().toISOString(), messageIndex: 4, summary: 'The warden names the shrine.', ops: [], error: '', mode: 'turn' });
    return state;
}

test('buildInjection is empty while dormant', () => {
    const state = createCampaign({ heroName: 'Ashrith' });
    state.active = false;
    assert.deepEqual(buildInjection(state), { text: '', tokens: 0, omitted: 0, sections: [], dropped: [] });
});

test('buildInjection includes scene, hero, present, threads, memory and ritual rule', () => {
    const state = populated();
    state.present.push(Object.keys(state.cast)[0]);
    const { text, tokens } = buildInjection(state);
    assert.match(text, /^\[WAYFARER\]/);
    assert.match(text, /\[\/WAYFARER\]$/);
    assert.match(text, /SCENE: Broken Shrine · ReVardanis · dusk · ashfall/);
    assert.match(text, /SITUATION: The road is watched\./);
    assert.match(text, /HERO: Ashrith — tier Extra, level 4\. HP 100\/100 · MP 50\/50\./);
    assert.equal(text.includes('HEALTH:'), false);
    assert.match(text, /NARRATION: Write only fiction\./);
    assert.match(text, /ABILITIES: Ash Step/);
    assert.match(text, /CONDITIONS: Bleeding/);
    assert.match(text, /PRESENT: Corvin Vale \(Extra\)/);
    assert.match(text, /OPEN THREADS:/);
    assert.match(text, /Find the key to the shrine/);
    assert.equal(text.includes('A closed debt'), false);
    assert.match(text, /KNOWN \(with witnesses\):/);
    assert.match(text, /The shrine is barred to the ash-marked\. \(witness: Corvin Vale\)/);
    assert.equal(text.includes('An old memory.'), false);
    assert.match(text, /CONTINUITY: The warden names the shrine\./);
    assert.match(text, /RULE: Monsters are nameless/);
    assert.equal(tokens, Math.ceil(text.length / 4));
});

test('buildInjection carries off-screen goals and the last known beat', () => {
    const state = populated();
    const warden = Object.values(state.cast)[0];
    applyOp(state, { op: 'cast.leave', id: warden.id, evidence: 'he left' }, { seq: 4 });
    applyOp(state, { op: 'cast.beat', id: warden.id, text: 'Corvin rides for the archive.', goal: 'Find the missing page.', evidence: 'rides for the archive' }, { seq: 5 });
    const { text } = buildInjection(state);
    assert.match(text, /ELSEWHERE/);
    assert.match(text, /Corvin Vale/);
    assert.match(text, /Find the missing page/);
    assert.match(text, /rides for the archive/);
});

test('buildInjection keeps the smallest budget bounded and reports omissions', () => {
    const state = populated();
    const { text, omitted } = buildInjection(state, { budget: 1 });
    assert.ok(omitted > 0);
    assert.match(text, /\(omitted \d+ state lines for budget\)/);
    assert.ok(text.length <= 430);
});

test('buildInjection omits nothing when the budget is generous', () => {
    const state = populated();
    const { omitted } = buildInjection(state, { budget: 10000 });
    assert.equal(omitted, 0);
});

test('buildInjection handles a minimal active state', () => {
    const state = createCampaign({ heroName: 'Ashrith' });
    state.scene = { day: 1 };
    const { text } = buildInjection(state);
    assert.match(text, /HERO: Ashrith/);
    assert.equal(text.includes('PRESENT:'), false);
});

test('stateDigest exposes live facts, not archived or resolved records', () => {
    const state = populated();
    const digest = stateDigest(state);
    assert.equal(digest.world.name, 'ReVardanis');
    assert.equal(digest.world.ritualRequired, true);
    assert.equal(digest.hero.name, 'Ashrith');
    assert.deepEqual(digest.hero.abilities.map(ability => ability.name), ['Ash Step']);
    assert.equal(digest.threads.length, 1);
    assert.equal(digest.threads[0].title, 'Find the key to the shrine');
    assert.equal(digest.memory.length, 1);
    assert.equal(digest.memory[0].text, 'The shrine is barred to the ash-marked.');
    assert.equal(digest.cast[0].name, 'Corvin Vale');
    assert.equal(digest.cast[0].notes.length <= 400, true);
});

test('stateDigest limits cast and memory windows', () => {
    const state = createCampaign({ heroName: 'Ashrith' });
    for (let i = 0; i < 35; i++) state.cast[`npc_${i}`] = { id: `npc_${i}`, name: `NPC ${i}`, status: 'unknown', aliases: [], titles: [] };
    for (let i = 0; i < 12; i++) state.memory.push({ id: `mem_${i}`, text: `Memory ${i}`, witnesses: [], archived: false });
    const digest = stateDigest(state);
    assert.equal(digest.cast.length, 30);
    assert.equal(digest.cast[0].name, 'NPC 5');
    assert.equal(digest.memory.length, 10);
    assert.equal(digest.memory[0].text, 'Memory 2');
});

test('an overdue thread becomes deterministic story pressure without naming mechanics', () => {
    const state = populated();
    state.seq = THREAD_DUE_TURNS + 4;
    state.threads[0].openedSeq = 1;
    const pressure = threadPressure(state);
    assert.equal(pressure.overdue.length, 1);
    assert.equal(pressure.chosen.thread.title, 'Find the key to the shrine');
    const { text } = buildInjection(state, { budget: 10000 });
    assert.match(text, /OVERDUE \(11 turns\)/);
    assert.match(text, /STORY PRESSURE: A promise is overdue/);
    assert.match(text, /Do not name a mechanic, thread, tracker, or die/);
    assert.equal(text.includes('d20'), false);
});

test('stateDigest carries NPC vitals and world tracker definitions', () => {
    const state = populated();
    const digest = stateDigest(state);
    assert.equal(digest.world.trackers.find(def => def.key === 'hp').scope, 'both');
    assert.equal(digest.cast[0].resources.hp.cur, 100);
    assert.equal(digest.cast[0].resources.mp, undefined);
});

test('findWitness resolves a witness reference', () => {
    const state = populated();
    const id = Object.keys(state.cast)[0];
    assert.equal(findWitness(state, 'Corvin Vale').id, id);
    assert.equal(findWitness(state, 'nobody'), null);
});
