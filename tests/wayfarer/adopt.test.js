import test from 'node:test';
import assert from 'node:assert/strict';

import { createCampaign } from '../../public/scripts/extensions/wayfarer/src/schema.js';
import { adoptionCounts, buildAdoptionMessages, runAdoption, sliceForAdoption } from '../../public/scripts/extensions/wayfarer/src/adopt.js';

function campaign() {
    return createCampaign({ heroName: 'Ashrith', title: 'The Ashen Crown', worldName: 'ReVardanis' });
}

function chat() {
    return [
        { is_user: true, name: 'Ashrith', mes: 'I enter the broken shrine.' },
        { name: 'Narrator', mes: 'Corvin Vale waits at the altar. "The ash-marked cannot pass," he says.' },
        { is_system: true, mes: 'System note.' },
        { is_user: true, name: 'Ashrith', mes: 'I offer him the old key.' },
        { name: 'Narrator', mes: 'He takes it. "The gate will open at dusk."' },
    ];
}

test('sliceForAdoption windows the transcript and skips system notes', () => {
    const slice = sliceForAdoption(chat(), { limit: 3 });
    assert.equal(slice.from, 2);
    assert.equal(slice.to, 4);
    assert.equal(slice.lines.includes('System note'), false);
    assert.match(slice.lines, /\[4\] Narrator/);
    assert.equal(sliceForAdoption([], {}).to, -1);
});

test('sliceForAdoption honours an explicit start', () => {
    const slice = sliceForAdoption(chat(), { limit: 1, from: 0 });
    assert.equal(slice.from, 0);
    assert.equal(slice.to, 4);
    assert.match(slice.lines, /\[0\] PLAYER/);
});

test('buildAdoptionMessages carries the world, existing state and slice', () => {
    const state = campaign();
    const { messages, slice } = buildAdoptionMessages(state, chat(), { limit: 2 });
    assert.equal(messages.length, 2);
    assert.match(messages[0].content, /initialising a campaign/);
    assert.match(messages[1].content, /ReVardanis/);
    assert.match(messages[1].content, /EXISTING STATE/);
    assert.match(messages[1].content, /The gate will open at dusk/);
    assert.equal(slice.from, 3);
});

test('runAdoption reconstructs state from keyed ops without evidence', async () => {
    const state = campaign();
    const content = JSON.stringify({
        scene: { location: 'Broken Shrine', region: 'ReVardanis', time: 'dusk' },
        ops: [
            { tag: 'cast.meet', who: 'the warden', name: 'Corvin Vale', tier: 'Extra' },
            { 'memory.add': { what: 'The ash-marked cannot pass the shrine gate.' } },
            { type: 'thread.open', description: 'Open the shrine gate at dusk' },
            { op: 'map.pin', where: 'Broken Shrine', x: 38, y: 62 },
        ],
        summary: 'Ashrith reaches the broken shrine and meets Corvin Vale.',
    });
    const response = { choices: [{ finish_reason: 'stop', message: { content } }] };
    const transport = async () => response;
    const result = await runAdoption({ transport, profileId: 'profile', state, chat: chat(), limit: 30 });
    assert.equal(result.state.active, true);
    assert.equal(result.state.scene.location, 'Broken Shrine');
    assert.equal(Object.keys(result.state.cast).length, 1);
    assert.equal(Object.values(result.state.cast)[0].name, 'Corvin Vale');
    assert.equal(result.state.memory.length, 1);
    assert.equal(result.state.memory[0].manual, false);
    assert.equal(result.state.memory[0].source, 'adoption');
    assert.equal(result.state.threads.length, 1);
    assert.equal(result.state.map.pins.length, 1);
    assert.equal(result.state.map.pins[0].x, 38);
    assert.equal(result.state.lastMessageIndex, 4);
    assert.equal(result.state.adoption.mode, 'raw-chat');
    assert.equal(result.state.journal.at(-1).mode, 'adoption');
    assert.match(result.summary, /broken shrine/);
    assert.deepEqual(result.counts, [
        { label: 'cast', value: 1 },
        { label: 'open threads', value: 1 },
        { label: 'memories', value: 1 },
        { label: 'places', value: 1 },
    ]);
    assert.deepEqual(result.warnings, []);
});

test('runAdoption can replace transcript-derived history', async () => {
    const state = campaign();
    state.cast.old = { id: 'old', designation: 'the old warden', name: 'Old Warden' };
    state.present.push('old');
    state.threads.push({ id: 'old-thread', title: 'Stale thread', status: 'open' });
    state.memory.push({ id: 'old-memory', text: 'A stale fact.', witnesses: [] });
    state.journal.push({ seq: 1, summary: 'Old receipt.' });
    let prompt = '';
    const transport = async (_profile, messages) => {
        prompt = messages[1].content;
        return JSON.stringify({ scene: { location: 'Broken Shrine' }, ops: [], summary: 'A fresh read.' });
    };
    const result = await runAdoption({ transport, profileId: 'profile', state, chat: chat(), replace: true });
    assert.doesNotMatch(prompt, /Old Warden|Stale thread/);
    assert.equal(Object.keys(result.state.cast).length, 0);
    assert.deepEqual(result.state.present, [result.state.hero.id]);
    assert.equal(result.state.threads.length, 0);
    assert.equal(result.state.memory.length, 0);
    assert.equal(result.state.journal.length, 1);
    assert.equal(result.state.journal[0].mode, 'adoption');
    assert.equal(result.state.seq, 1);
    assert.equal(result.state.scene.location, 'Broken Shrine');
});

test('runAdoption reports invalid ops as warnings but keeps valid ones', async () => {
    const state = campaign();
    const transport = async () => JSON.stringify({
        ops: [
            { op: 'thread.open', title: 'Find the gate' },
            { op: 'thread.resolve', id: 'missing' },
        ],
        summary: 'A thread and a bad resolve.',
    });
    const result = await runAdoption({ transport, profileId: 'profile', state, chat: chat() });
    assert.equal(result.state.threads.length, 1);
    assert.match(result.warnings.join(' '), /thread.resolve/);
});

test('runAdoption requires transport and a profile', async () => {
    const state = campaign();
    await assert.rejects(runAdoption({ state, chat: chat(), profileId: 'p' }), /transport is not available/);
    await assert.rejects(runAdoption({ transport: async () => '', profileId: '', state, chat: chat() }), /No director profile/);
});

test('runAdoption surfaces an empty response as a clear error', async () => {
    const state = campaign();
    const transport = async () => ({ choices: [{ finish_reason: 'length', message: { content: '' } }] });
    await assert.rejects(runAdoption({ transport, profileId: 'p', state, chat: chat() }), /Empty director response/);
});

test('adoptionCounts never produces negative deltas', () => {
    const before = campaign();
    const after = campaign();
    after.cast.npc = { id: 'npc' };
    after.threads.push({ status: 'open' });
    after.memory.push({ archived: false });
    after.map.pins.push({});
    assert.deepEqual(adoptionCounts(before, after), [
        { label: 'cast', value: 1 },
        { label: 'open threads', value: 1 },
        { label: 'memories', value: 1 },
        { label: 'places', value: 1 },
    ]);
    assert.deepEqual(adoptionCounts(after, before), [
        { label: 'cast', value: 0 },
        { label: 'open threads', value: 0 },
        { label: 'memories', value: 0 },
        { label: 'places', value: 0 },
    ]);
});
