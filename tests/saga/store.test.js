/* global globalThis */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    addCards, currentOwner, handleMessageDeleted, loadChatState, loadVault, markMessageChanged,
    promoteCard, saveChatState, saveVault,
} from '../../public/scripts/extensions/saga/src/store.js';
import { normalizeCard, normalizeState } from '../../public/scripts/extensions/saga/src/schema.js';

function card(overrides = {}) {
    return normalizeCard({
        kind: 'event', title: 'The gate opens', text: 'The gate opened for Alice.',
        evidence: [{ message: 2, quote: 'The gate opened.', exact: true }],
        ...overrides,
    });
}

function context(overrides = {}) {
    return {
        chat: [],
        chatMetadata: {},
        characters: [{ name: 'Alice', avatar: 'alice.png' }],
        characterId: 0,
        groups: [],
        ...overrides,
    };
}

test('loadChatState returns an empty normalized state', () => {
    const state = loadChatState(context());
    assert.equal(state.cards.length, 0);
    assert.equal(state.lastExtractedIndex, -1);
});

test('saveChatState writes metadata and debounces', () => {
    let saved = 0;
    const c = context({ saveMetadataDebounced: () => { saved += 1; } });
    const state = normalizeState({ lastExtractedIndex: 4 });
    saveChatState(c, state);
    assert.equal(c.chatMetadata.saga.lastExtractedIndex, 4);
    assert.equal(saved, 1);
});

test('addCards merges a duplicate and keeps both pieces of evidence', () => {
    const first = card({ id: 'one' });
    const second = card({ id: 'two', evidence: [{ message: 3, quote: 'It opened.', exact: true }] });
    const result = addCards(normalizeState({ cards: [first] }), [second]);
    assert.equal(result.added.length, 0);
    assert.equal(result.merged.length, 1);
    assert.equal(result.state.cards.length, 1);
    assert.equal(result.state.cards[0].evidence.length, 2);
    assert.equal(result.state.cards[0].from, 2);
    assert.equal(result.state.cards[0].to, 3);
});

test('addCards merges title variants of the same event', () => {
    const first = card({ id: 'one', title: 'The gate opens' });
    const second = card({
        id: 'two', title: 'The gate opens at dawn',
        text: 'At dawn, the gate opened for Alice.',
        evidence: [{ message: 4, quote: 'At dawn.', exact: true }],
    });
    const result = addCards(normalizeState({ cards: [first] }), [second]);
    assert.equal(result.added.length, 0);
    assert.equal(result.merged.length, 1);
    assert.equal(result.state.cards.length, 1);
    assert.equal(result.state.cards[0].evidence.length, 2);
});

test('addCards dedupes even when the model supplies a supersedes id', () => {
    const one = card({ id: 'one' });
    const old = card({ id: 'old', title: 'An older gate', text: 'The older gate opened for Alice long ago.' });
    const candidate = card({ id: 'two', supersedes: ['old'] });
    const result = addCards(normalizeState({ cards: [one, old] }), [candidate]);
    assert.equal(result.added.length, 0);
    assert.equal(result.merged.length, 1);
    assert.equal(result.state.cards.length, 2);
    assert.equal(result.state.cards.find(item => item.id === 'old').supersededBy, 'one');
    assert.equal(result.state.cards.find(item => item.id === 'old').status, 'superseded');
});

test('addCards supersedes an older card when asked', () => {
    const old = card({ id: 'old', kind: 'fact', title: 'The gate is sealed', text: 'The gate is sealed.' });
    const replacement = card({ id: 'new', kind: 'fact', title: 'The gate is open', text: 'The gate is open now.', supersedes: ['old'] });
    const result = addCards(normalizeState({ cards: [old] }), [replacement]);
    const previous = result.state.cards.find(item => item.id === 'old');
    assert.equal(previous.status, 'superseded');
    assert.equal(previous.supersededBy, 'new');
});

test('addCards skips text without evidence', () => {
    const result = addCards(normalizeState({}), [card({ evidence: [] })]);
    assert.equal(result.added.length, 0);
    assert.equal(result.skipped.length, 1);
});

test('markMessageChanged marks cited and covered records stale', () => {
    const cited = card({ id: 'cited', from: 2, to: 2 });
    const covered = card({ id: 'covered', kind: 'fact', title: 'Range', text: 'A range.', from: 1, to: 4, evidence: [] });
    const untouched = card({ id: 'untouched', kind: 'fact', title: 'Other', text: 'Other.', from: 8, to: 9, evidence: [] });
    const state = normalizeState({ cards: [cited, covered, untouched], arcs: [{ id: 'a', title: 'Arc', text: 'Arc.', from: 0, to: 5 }] });
    const count = markMessageChanged(state, 2);
    assert.equal(count, 3);
    assert.equal(state.cards.find(item => item.id === 'cited').stale, true);
    assert.equal(state.cards.find(item => item.id === 'covered').stale, true);
    assert.equal(state.cards.find(item => item.id === 'untouched').stale, false);
    assert.equal(state.arcs[0].stale, true);
});

test('handleMessageDeleted shifts later indices and preserves earlier ones', () => {
    const affected = card({ id: 'affected', from: 1, to: 3, evidence: [{ message: 1, quote: 'a' }, { message: 3, quote: 'c' }] });
    const later = card({ id: 'later', kind: 'fact', title: 'Later', text: 'Later.', from: 4, to: 4, evidence: [{ message: 4, quote: 'd' }] });
    const state = normalizeState({ cards: [affected, later], lastExtractedIndex: 4, arcs: [{ id: 'a', title: 'Arc', text: 'Arc.', from: 0, to: 4 }] });
    const result = handleMessageDeleted(state, 1);
    assert.equal(result.cards, 1);
    assert.equal(state.cards.find(item => item.id === 'affected').stale, true);
    assert.deepEqual(state.cards.find(item => item.id === 'affected').evidence.map(item => item.message), [2]);
    assert.deepEqual(state.cards.find(item => item.id === 'later').evidence.map(item => item.message), [3]);
    assert.equal(state.lastExtractedIndex, 3);
    assert.equal(state.arcs[0].to, 3);
});

test('cross-chat promotion moves the card into localStorage', () => {
    const memory = new Map();
    globalThis.localStorage = {
        getItem: key => memory.get(key) ?? null,
        setItem: (key, value) => memory.set(key, value),
        removeItem: key => memory.delete(key),
    };
    const c = context();
    const state = normalizeState({ cards: [card({ id: 'promoted' })] });
    const result = promoteCard(state, c, 'promoted', {});
    assert.equal(result.ok, true);
    assert.equal(state.cards.length, 0);
    const vault = loadVault(c, 'character');
    assert.equal(vault.cards.length, 1);
    assert.equal(vault.cards[0].scope, 'character');
    assert.equal(currentOwner(c).owner, 'alice.png');
    delete globalThis.localStorage;
});

test('saveVault refuses without an owner', () => {
    const c = context({ characters: [], characterId: 0 });
    assert.equal(saveVault(c, { cards: [] }, 'character'), false);
});
