import test from 'node:test';
import assert from 'node:assert/strict';
import {
    arcWindow, nextWindow, regenerateChapter, runArc, runExtraction, validateCards,
} from '../../public/scripts/extensions/saga/src/extract.js';
import { parseJsonObject, repairMessages, transcriptStats } from '../../public/scripts/extensions/saga/src/prompt.js';
import { deleteArc, normalizeCard, normalizeState } from '../../public/scripts/extensions/saga/src/schema.js';

test('chapter backlog retries the earliest interval without expanding it', () => {
    const c = { chat: Array(81) };
    const state = normalizeState({ lastExtractedIndex: 80, lastArcIndex: -1 });
    const ranges = [];
    for (let win; (win = arcWindow(state, c, { arcEvery: 12 }));) {
        assert.deepEqual(arcWindow(state, c, { arcEvery: 12 }), win);
        ranges.push([win.from, win.to]);
        state.lastArcIndex = win.to;
    }
    assert.deepEqual(ranges, [[0, 11], [12, 23], [24, 35], [36, 47], [48, 59], [60, 71]]);
});

test('scan counts excluded, empty, truncated and over-budget messages', () => {
    const messages = [{ is_system: true }, { mes: '' }, { mes: 'x'.repeat(1500) }, { mes: 'y'.repeat(500) }];
    const stats = transcriptStats(messages, 0, 3, { perMessage: 1400, total: 1600 });
    assert.equal(stats.skipped, 3);
    assert.equal(stats.truncated, 1);
    assert.match(stats.text, /^\[2\]/);
});

test('default extraction budget fits twelve 2048-character messages plus labels', () => {
    const messages = Array.from({ length: 12 }, () => ({ name: 'Alice', mes: 'x'.repeat(2048) }));
    messages[0].mes += 'y';
    messages.push({ mes: 'z' });
    const stats = transcriptStats(messages, 0, 12);
    assert.equal(stats.skipped, 1);
    assert.equal(stats.truncated, 1);
    assert.ok(stats.text.includes('x'.repeat(2047) + '…'));
    assert.ok(stats.text.endsWith('[11] Alice: ' + 'x'.repeat(2048)));
});

function chat() {
    return [
        { is_user: true, name: 'You', mes: 'We reach the sealed gate.' },
        { is_user: false, name: 'Alice', mes: 'The gate is sealed. I know the old word.' },
        { is_user: false, name: 'Bob', mes: 'Then say it before the guards arrive.' },
        { is_user: false, name: 'Alice', mes: 'The word is ash, and the gate opens.' },
        { is_user: true, name: 'You', mes: 'We step through.' },
    ];
}

function settings() {
    return { autoApprove: true, batchSize: 8, arcEvery: 4 };
}

test('validateCards keeps exact evidence and rejects invented evidence', () => {
    const result = validateCards([
        {
            kind: 'event', title: 'Gate', text: 'Alice opens the gate.', importance: 4,
            evidence: [{ message: 3, quote: 'the gate opens' }], confidence: 0.9,
        },
        {
            kind: 'event', title: 'Invented', text: 'A dragon appears.',
            evidence: [{ message: 3, quote: 'a dragon appears' }],
        },
        {
            kind: 'event', title: 'No source', text: 'Something happens.', evidence: [{ message: 99, quote: 'x' }],
        },
    ], { chat: chat(), from: 0, to: 4, knownIds: new Set() });
    assert.equal(result.cards.length, 2);
    assert.equal(result.cards[0].evidence[0].exact, true);
    assert.equal(result.cards[1].evidence[0].exact, false);
    assert.equal(result.cards[1].review, 'new');
    assert.equal(result.warnings.length, 1);
});

test('one exact citation is enough to auto-approve mixed evidence', () => {
    const result = validateCards([{
        kind: 'event', title: 'Gate', text: 'Alice opens the gate.', confidence: 0.9,
        evidence: [
            { message: 3, quote: 'the gate opens' },
            { message: 2, quote: 'a paraphrase that is not present' },
        ],
    }], { chat: chat(), from: 0, to: 4, knownIds: new Set() });
    assert.equal(result.cards.length, 1);
    assert.equal(result.cards[0].review, 'auto');
    assert.ok(result.cards[0].confidence >= 0.55);
});

test('smart-memory types survive extraction with their durability', () => {
    const result = validateCards([
        {
            kind: 'scene', title: 'Rain', text: 'Rain falls on the gate.', importance: 1,
            evidence: [{ message: 2, quote: 'before the guards arrive' }],
        },
        {
            kind: 'preference', title: 'Slow burn', text: 'The user enjoys slow, tense scenes.', importance: 2,
            evidence: [{ message: 3, quote: 'the word is ash' }],
        },
        {
            kind: 'development', title: 'Trust grows', text: 'Alice begins to trust Bob.', importance: 3,
            evidence: [{ message: 3, quote: 'the gate opens' }],
        },
    ], { chat: chat(), from: 0, to: 4, knownIds: new Set() });
    assert.deepEqual(result.cards.map(card => card.kind), ['scene', 'preference', 'development']);
    assert.deepEqual(result.cards.map(card => card.expiration), ['scene', 'permanent', 'session']);
    assert.equal(result.cards[0].importance, 1);
});

test('promise aliases and object evidence are normalized', () => {
    const messages = chat();
    messages[3] = { mes: 'I promised Enna I would bring the compass home.' };
    const result = validateCards([{
        kind: 'promise', what_was_promised: 'bring the compass home',
        who_promised: 'Mara', to_whom: 'Enna',
        evidence: { message: 99, quote: 'I promised Enna I would bring the compass home' },
    }], { chat: messages, from: 0, to: 4, knownIds: new Set() });
    assert.equal(result.cards.length, 1);
    assert.equal(result.cards[0].kind, 'promise');
    assert.match(result.cards[0].text, /bring the compass home/);
    assert.deepEqual(result.cards[0].participants, ['Mara', 'Enna']);
    assert.equal(result.cards[0].evidence[0].message, 3);
    assert.equal(result.cards[0].evidence[0].exact, true);
});

test('promise cards without explicit promise wording are rejected', () => {
    const result = validateCards([{
        kind: 'promise', title: 'The sea remembers', text: 'The sea promises Mara it will not forget.',
        evidence: [{ message: 2, quote: 'Then say it before the guards arrive.' }],
    }], { chat: chat(), from: 0, to: 4, knownIds: new Set() });
    assert.equal(result.cards.length, 0);
    assert.match(result.warnings[0], /no explicit promise/);
});

test('promises only reported as kept do not create a duplicate', () => {
    const messages = chat();
    messages[3] = { mes: 'I brought it back. I kept my promise.' };
    const result = validateCards([{
        kind: 'promise', title: 'Salt key promise', text: 'Mara kept her promise.',
        evidence: [{ message: 3, quote: 'I brought it back. I kept my promise.' }],
    }], { chat: messages, from: 0, to: 4, knownIds: new Set() });
    assert.equal(result.cards.length, 0);
    assert.match(result.warnings[0], /only remembered or reported as kept/);
});

test('a remembered promise reference does not create a new card', () => {
    const messages = chat();
    messages[3] = { mes: 'He had promised the key would fit the lock.' };
    const result = validateCards([{
        kind: 'promise', title: 'The key promise', text: 'Ilyan had promised the key would fit.',
        evidence: [{ message: 3, quote: 'He had promised the key would fit the lock.' }],
    }], { chat: messages, from: 0, to: 4, knownIds: new Set() });
    assert.equal(result.cards.length, 0);
    assert.match(result.warnings[0], /only remembered/);
});

test('private extraction without knowers is flagged and stays out of public context', () => {
    const result = validateCards([{
        kind: 'secret', title: 'Heir', text: 'Alice is the heir.',
        evidence: [{ message: 1, quote: 'I know the old word.' }],
    }], { chat: chat(), from: 0, to: 4, knownIds: new Set() });
    assert.equal(result.cards[0].audience, 'private');
    assert.equal(result.cards[0].review, 'new');
    assert.match(result.warnings[0], /no knowers/);
});

test('runExtraction advances only after a valid batch', async () => {
    let calls = 0;
    const transport = async () => {
        calls += 1;
        return JSON.stringify({ cards: [{
            kind: 'event', title: 'Gate opens', text: 'Alice speaks the word and the gate opens.',
            importance: 4, participants: ['Alice'],
            evidence: [{ message: 3, quote: 'the gate opens' }], confidence: 0.9,
        }] });
    };
    const result = await runExtraction({
        transport, profileId: 'p', context: { chat: chat() }, state: normalizeState({}),
        settings: settings(), from: 0, to: 4,
    });
    assert.equal(calls, 1);
    assert.equal(result.state.lastExtractedIndex, 4);
    assert.equal(result.state.cards.length, 1);
    assert.equal(result.cards.length, 1);
});

test('runExtraction repairs a malformed response once', async () => {
    let calls = 0;
    const transport = async () => {
        calls += 1;
        if (calls === 1) return 'not json';
        return '{"cards":[]}';
    };
    const result = await runExtraction({
        transport, profileId: 'p', context: { chat: chat() }, state: normalizeState({}),
        settings: settings(), from: 0, to: 4,
    });
    assert.equal(calls, 2);
    assert.equal(result.state.lastExtractedIndex, 4);
});

test('runExtraction adds a promise card when the main pass misses one', async () => {
    const promiseChat = [...chat(), { is_user: true, name: 'You', mes: 'I promise I will bring the compass home.' }];
    let calls = 0;
    const transport = async (profileId, messages) => {
        calls += 1;
        if (/Find only a promise/i.test(messages[1].content)) {
            return JSON.stringify({ cards: [{
                kind: 'promise', title: 'Bring the compass home',
                text: 'The user promises Alice to bring the compass home.',
                importance: 3, expiration: 'permanent', participants: ['You', 'Alice'],
                evidence: [{ message: 5, quote: 'I promise I will bring the compass home.' }],
                confidence: 0.9,
            }] });
        }
        return JSON.stringify({ cards: [] });
    };
    const result = await runExtraction({
        transport, profileId: 'p', context: { chat: promiseChat }, state: normalizeState({}),
        settings: settings(), from: 0, to: 5,
    });
    assert.equal(calls, 2);
    assert.equal(result.state.cards.length, 1);
    assert.equal(result.state.cards[0].kind, 'promise');
    assert.equal(result.state.lastExtractedIndex, 5);
});

test('runArc stores a public chapter and advances its index', async () => {
    const transport = async () => JSON.stringify({ title: 'The Gate', text: 'Alice opens the sealed gate with the old word.', characters: ['Alice'] });
    const state = normalizeState({ lastExtractedIndex: 4, lastArcIndex: -1 });
    const result = await runArc({
        transport, profileId: 'p', context: { chat: chat() }, state,
        from: 0, to: 4,
    });
    assert.equal(result.state.arcs.length, 1);
    assert.equal(result.state.arcs[0].title, 'The Gate');
    assert.equal(result.state.lastArcIndex, 4);
});

test('regenerateChapter rebuilds a tombstone over its own range with the current cards', async () => {
    const transport = async () => JSON.stringify({ title: 'The Gate, again', text: 'Alice opens the gate.', characters: ['Alice'] });
    const state = normalizeState({
        lastExtractedIndex: 9,
        lastArcIndex: 4,
        cards: [
            normalizeCard({ id: 'c-in', kind: 'event', title: 'Gate', text: 'The gate opened.', evidence: [{ message: 2 }], from: 2, to: 2 }),
            normalizeCard({ id: 'c-private', kind: 'event', title: 'Badge', text: 'Secret badge.', audience: 'private', knowers: ['Alice'], evidence: [{ message: 3 }], from: 3, to: 3 }),
            normalizeCard({ id: 'c-out', kind: 'event', title: 'Later', text: 'Later.', evidence: [{ message: 8 }], from: 8, to: 8 }),
        ],
        arcs: [{ id: 'a1', title: 'Arrival', text: 'They arrived.', from: 0, to: 4 }],
    });
    deleteArc(state, 'a1');
    const result = await regenerateChapter({ transport, profileId: 'p', context: { chat: chat() }, state, id: 'a1' });
    assert.equal(result.ok, true);
    const arc = result.state.arcs[0];
    assert.equal(arc.id, 'a1');
    assert.equal(arc.deleted, false);
    assert.equal(arc.from, 0);
    assert.equal(arc.to, 4);
    assert.equal(arc.title, 'The Gate, again');
    assert.equal(arc.text, 'Alice opens the gate.');
    assert.deepEqual(arc.cardIds, ['c-in'], 'only public cards inside the range are cited');
    assert.equal(result.state.lastArcIndex, 4, 'regeneration never moves the arc cursor');
    assert.equal(result.state.lastExtractedIndex, 9, 'regeneration never moves the scan cursor');
});

test('regenerateChapter reports missing, live, and failed chapters without touching state', async () => {
    const state = normalizeState({ arcs: [{ id: 'a1', title: 'Arrival', text: 'Text.', from: 0, to: 4 }] });
    const missing = await regenerateChapter({ transport: async () => '{}', profileId: 'p', context: { chat: chat() }, state, id: 'nope' });
    assert.equal(missing.ok, false);
    const live = await regenerateChapter({ transport: async () => '{}', profileId: 'p', context: { chat: chat() }, state, id: 'a1' });
    assert.equal(live.ok, false);
    deleteArc(state, 'a1');
    await assert.rejects(() => regenerateChapter({
        transport: async () => JSON.stringify({ title: 'Empty', text: '' }),
        profileId: 'p', context: { chat: chat() }, state, id: 'a1',
    }));
    assert.equal(state.arcs[0].deleted, true, 'a failed recap leaves the tombstone in place');
});

test('windows honor batch size and chapter interval', () => {
    const c = { chat: new Array(20).fill({ mes: 'x' }) };
    assert.deepEqual(nextWindow(c, normalizeState({ lastExtractedIndex: 3 }), { batchSize: 5 }), { from: 4, to: 8 });
    assert.equal(nextWindow({ chat: [] }, normalizeState({}), { batchSize: 5 }), null);
    assert.equal(arcWindow(normalizeState({ lastExtractedIndex: 11, lastArcIndex: -1 }), c, { arcEvery: 12 })?.to, 11);
    assert.equal(arcWindow(normalizeState({ lastExtractedIndex: 4, lastArcIndex: -1 }), c, { arcEvery: 12 }), null);
});

test('extraction leaves the recent verbatim tail unprocessed', () => {
    const c = { chat: new Array(20).fill({ mes: 'x' }) };
    assert.deepEqual(nextWindow(c, normalizeState({ lastExtractedIndex: 3 }), { batchSize: 5, recentTurns: 4 }), { from: 4, to: 8 });
    assert.deepEqual(nextWindow(c, normalizeState({ lastExtractedIndex: 13 }), { batchSize: 5, recentTurns: 4 }), { from: 14, to: 15 });
    assert.equal(nextWindow(c, normalizeState({ lastExtractedIndex: 15 }), { batchSize: 5, recentTurns: 4 }), null);
    assert.equal(nextWindow(c, normalizeState({ lastExtractedIndex: 16 }), { batchSize: 5, recentTurns: 4 }), null);
});

test('parseJsonObject salvages complete cards from a truncated reply', () => {
    const raw = '{"cards":[{"kind":"event","title":"Gate","text":"Alice opens the gate.","importance":3,"evidence":[{"message":3,"quote":"the gate opens"}],"confidence":0.9},{"kind":"event","title":"Cut","text":"unfinished';
    const parsed = parseJsonObject(raw);
    assert.equal(parsed.__partial, true);
    assert.equal(parsed.cards.length, 1);
    assert.equal(parsed.cards[0].title, 'Gate');
});

test('parseJsonObject repairs literal newlines and trailing commas', () => {
    const raw = 'Here is the result:\n\n{"cards":[{"kind":"event","title":"Gate","text":"Alice opens\nthe gate.","evidence":[{"message":3,"quote":"the gate opens"}],},],}';
    const parsed = parseJsonObject(raw);
    assert.equal(parsed.cards.length, 1);
    assert.match(parsed.cards[0].text, /Alice opens/);
});

test('parseJsonObject repairs a doubled closing quote', () => {
    const raw = '{"cards":[{"kind":"fact","title":"Bell","text":"Thirteen strokes opens the gate."","importance":3,"evidence":[{"message":3,"quote":"the gate opens"}]}]}';
    const parsed = parseJsonObject(raw);
    assert.equal(parsed.cards.length, 1);
    assert.equal(parsed.cards[0].text, 'Thirteen strokes opens the gate.');
});

test('repairMessages asks for a compact reply after a truncated response', () => {
    const messages = repairMessages('{"cards":[', { compact: true, kind: 'cards' });
    assert.match(messages[1].content, /at most 3 cards/);
    assert.match(messages[1].content, /45 words/);
});

test('runExtraction uses a larger budget and retries compactly after length truncation', async () => {
    let calls = 0;
    const tokens = [];
    const prompts = [];
    const transport = async (profileId, messages, maxTokens) => {
        calls += 1;
        tokens.push(maxTokens);
        prompts.push(messages);
        if (calls === 1) {
            return {
                choices: [{
                    finish_reason: 'length',
                    message: { content: '{"cards":[{"kind":"event","title":"Cut","text":"unfinished' },
                }],
            };
        }
        return JSON.stringify({ cards: [{
            kind: 'event', title: 'Gate opens', text: 'Alice speaks the word and the gate opens.',
            importance: 3, evidence: [{ message: 3, quote: 'the gate opens' }],
        }] });
    };
    const result = await runExtraction({
        transport, profileId: 'p', context: { chat: chat() }, state: normalizeState({}),
        settings: settings(), from: 0, to: 4,
    });
    assert.equal(calls, 2);
    assert.deepEqual(tokens, [4096, 4096]);
    assert.match(prompts[1].at(-1).content, /at most 3 cards/);
    assert.equal(result.state.cards.length, 1);
    assert.equal(result.state.lastExtractedIndex, 4);
});

