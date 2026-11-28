import test from 'node:test';
import assert from 'node:assert/strict';

import { createCampaign } from '../../public/scripts/extensions/wayfarer/src/schema.js';
import { buildTurnMessages, directorLabel, extractContent, parseDirectorJson, recentTranscript, runDirector, summarizeOps, validateDirectorResult } from '../../public/scripts/extensions/wayfarer/src/director.js';

function campaign() {
    return createCampaign({ heroName: 'Ashrith', title: 'The Ashen Crown', worldName: 'ReVardanis' });
}

function chat() {
    return [
        { is_user: true, name: 'Ashrith', mes: 'I kneel at the broken shrine.' },
        { name: 'Narrator', mes: 'The ash falls like grey snow.' },
        { is_system: true, mes: 'System note that must not leak.' },
        { is_user: true, name: 'Ashrith', mes: 'I touch the stone.' },
        { name: 'Narrator', mes: 'The stone is warm.' },
    ];
}

test('parseDirectorJson reads plain, fenced, prefixed and array payloads', () => {
    assert.deepEqual(parseDirectorJson('{"scene":{},"ops":[],"summary":"ok"}'), { scene: {}, ops: [], summary: 'ok' });
    assert.deepEqual(parseDirectorJson('```json\n{"scene":{"location":"Shrine"},"ops":[]}\n```'), { scene: { location: 'Shrine' }, ops: [] });
    assert.deepEqual(parseDirectorJson('Here is the bookkeeping:\n{"ops":[{"op":"memory.add","text":"x"}]}\nDone.'), { ops: [{ op: 'memory.add', text: 'x' }] });
    assert.deepEqual(parseDirectorJson('[{"op":"scene.set","location":"Shrine"},{"op":"memory.add","text":"x"}]'), { scene: {}, ops: [{ op: 'scene.set', location: 'Shrine' }, { op: 'memory.add', text: 'x' }], summary: '' });
});

test('parseDirectorJson rejects empty and non-JSON responses', () => {
    assert.throws(() => parseDirectorJson(''), /Empty director response/);
    assert.throws(() => parseDirectorJson('The director is thinking.'), /no JSON object/);
    assert.throws(() => parseDirectorJson('{broken'), /JSON/);
});

test('validateDirectorResult accepts keyed ops and field synonyms', () => {
    const parsed = {
        scene: { location: 'Broken Shrine' },
        ops: [
            { tag: 'cast.meet', character: 'the warden', name: 'Corvin Vale', evidence: 'the warden' },
            { 'memory.add': { what: 'The shrine is barred.', witnesses: ['Corvin Vale'], evidence: 'barred' } },
            { type: 'thread.open', goal: 'Find the key to the shrine', evidence: 'find the key' },
            { op: 'map.pin', where: 'Broken Shrine', x: 38, y: 62, evidence: 'shrine' },
            { op: 'name.grant', who: 'the warden', name: 'Corvin Vale', evidence: 'Corvin Vale' },
            { op: 'thread.resolve', what: 'Find the key to the shrine', evidence: 'key found' },
        ],
        summary: 'The warden is named at the shrine.',
    };
    const result = validateDirectorResult(parsed);
    assert.equal(result.scene.location, 'Broken Shrine');
    assert.equal(result.ops.length, 6);
    assert.deepEqual(result.ops[0], { tag: 'cast.meet', character: 'the warden', name: 'Corvin Vale', evidence: 'the warden', op: 'cast.meet', designation: 'the warden' });
    assert.equal(result.ops[1].text, 'The shrine is barred.');
    assert.equal(result.ops[2].title, 'Find the key to the shrine');
    assert.equal(result.ops[3].name, 'Broken Shrine');
    assert.equal(result.ops[4].entity, 'the warden');
    assert.equal(result.ops[5].id, 'Find the key to the shrine');
});

test('validateDirectorResult expands grouped memory facts', () => {
    const result = validateDirectorResult({ ops: [{ op: 'memory.add', text: 'parent', witnesses: ['hero'], evidence: 'q', facts: [
        { text: 'The shrine is barred.', kind: 'fact' },
        { text: 'Corvin keeps the key.', witnesses: ['Corvin Vale'], kind: 'secret', evidence: 'key quote' },
    ] }] });
    assert.equal(result.ops.length, 2);
    assert.equal(result.ops[0].text, 'The shrine is barred.');
    assert.equal(result.ops[0].witnesses[0], 'hero');
    assert.equal(result.ops[1].witnesses[0], 'Corvin Vale');
    assert.equal(result.ops[1].evidence, 'key quote');
    assert.match(result.warnings[0], /Expanded 1/);
});

test('validateDirectorResult caps ops and warns', () => {
    const ops = Array.from({ length: 20 }, (_, i) => ({ op: 'memory.add', text: `Fact ${i}.`, evidence: 'q' }));
    const result = validateDirectorResult({ ops });
    assert.equal(result.ops.length, 14);
    assert.match(result.warnings.at(-1), /only the first 14/);
});

test('recentTranscript honours the window and skips system notes', () => {
    const lines = recentTranscript(chat(), 4, 3);
    assert.equal(lines.includes('System note'), false);
    assert.equal(lines.includes('[4] Narrator'), true);
    assert.equal(lines.includes('[0] PLAYER'), false);
    assert.equal(recentTranscript(chat(), 4, 10).split('\n\n').length, 4);
});

test('buildTurnMessages carries the compact state and the directive', () => {
    const state = campaign();
    state.world.ritualRequired = true;
    const messages = buildTurnMessages(state, chat(), 4);
    assert.equal(messages.length, 2);
    assert.match(messages[0].content, /Return exactly this shape/);
    assert.match(messages[1].content, /CURRENT STATE/);
    assert.match(messages[1].content, /ReVardanis/);
    assert.match(messages[1].content, /ritual naming required/);
    assert.match(messages[1].content, /The stone is warm/);
    assert.equal(messages[1].content.includes('System note'), false);
});

test('extractContent handles strings, message content and text parts', () => {
    assert.equal(extractContent('plain'), 'plain');
    assert.equal(extractContent({ content: 'content' }), 'content');
    assert.equal(extractContent({ text: 'text' }), 'text');
    assert.equal(extractContent({ choices: [{ message: { content: 'choice' } }] }), 'choice');
    assert.equal(extractContent({ choices: [{ message: { content: [{ text: 'a' }, { text: 'b' }] } }] }), 'ab');
    assert.equal(extractContent({ choices: [{}] }), '');
});

test('runDirector accepts a raw chat-completion response', async () => {
    const state = campaign();
    const transport = async () => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ scene: { location: 'Broken Shrine' }, ops: [], summary: 'The road ends.' }) } }] });
    const result = await runDirector({ transport, profileId: 'p', state, chat: chat(), messageIndex: 4 });
    assert.equal(result.parsed.summary, 'The road ends.');
    assert.equal(result.parsed.scene.location, 'Broken Shrine');
    assert.equal(result.strictUsed, false);
});

test('runDirector reports an empty response with the finish reason', async () => {
    const state = campaign();
    const transport = async () => ({ choices: [{ finish_reason: 'length', message: { content: '' } }] });
    await assert.rejects(
        runDirector({ transport, profileId: 'p', state, chat: chat(), messageIndex: 4 }),
        /Empty director response \(finish: length\)/,
    );
});

test('runDirector repairs malformed JSON once, only in strict mode', async () => {
    const state = campaign();
    let calls = 0;
    const transport = async (_profile, messages) => {
        calls++;
        if (calls <= 2) return 'not json';
        assert.match(messages[0].content, /repair malformed JSON/i);
        return JSON.stringify({ ops: [], summary: 'Repaired.' });
    };
    await assert.rejects(runDirector({ transport, profileId: 'p', state, chat: chat(), messageIndex: 4 }), /Director JSON invalid/);
    assert.equal(calls, 1);
    const repaired = await runDirector({ transport, profileId: 'p', state, chat: chat(), messageIndex: 4, strict: true });
    assert.equal(calls, 3);
    assert.equal(repaired.strictUsed, true);
    assert.equal(repaired.parsed.summary, 'Repaired.');
});

test('runDirector refuses a missing transport or profile', async () => {
    const state = campaign();
    await assert.rejects(runDirector({ state, chat: chat(), messageIndex: 4 }), /transport is not available/);
    await assert.rejects(runDirector({ transport: async () => '', profileId: '', state, chat: chat(), messageIndex: 4 }), /No director profile/);
});

test('summarizeOps and directorLabel are compact labels', () => {
    assert.equal(summarizeOps([{ label: 'HP 4/10' }, { label: 'Thread: Key' }, {}]), 'HP 4/10 · Thread: Key');
    assert.equal(directorLabel(campaign()), 'Ashrith · Common');
    assert.equal(directorLabel(null), 'Wayfarer');
});
