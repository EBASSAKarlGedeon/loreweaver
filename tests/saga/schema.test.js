import test from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_SETTINGS, deleteArc, isExpired, isKindEnabled, isLive, isVisible, normalizeArc, normalizeCard,
    normalizeDisabledKinds, normalizeSettings, normalizeState, reconcileSupersession, regenerateArc, visibleCards,
} from '../../public/scripts/extensions/saga/src/schema.js';
import { addArc, addCards, setArcArchived } from '../../public/scripts/extensions/saga/src/store.js';
import { buildInjection } from '../../public/scripts/extensions/saga/src/context.js';
import { scoreCards, selectArcs } from '../../public/scripts/extensions/saga/src/retrieval.js';

const evidence = [{ message: 2, quote: 'The gate is sealed.', exact: true }];

function card(overrides = {}) {
    return normalizeCard({ kind: 'event', title: 'The gate opens', text: 'The gate opened.', evidence, ...overrides });
}

test('settings are clamped and defaulted', () => {
    const settings = normalizeSettings({ autoEvery: 1, maxInjectTokens: 99999, pov: 'Alice' });
    assert.equal(settings.autoEvery, 2);
    assert.equal(settings.maxInjectTokens, 16384);
    assert.equal(normalizeSettings({ maxInjectTokens: 8192 }).maxInjectTokens, 8192);
    assert.equal(settings.pov, 'Alice');
    assert.equal(settings.enabled, true);
    assert.equal(normalizeSettings(null).auto, DEFAULT_SETTINGS.auto);
});

test('cards derive their range from evidence', () => {
    const card = normalizeCard({ kind: 'event', title: 'Gate', text: 'The gate sealed.', evidence });
    assert.equal(card.from, 2);
    assert.equal(card.to, 2);
    assert.equal(card.status, 'active');
    assert.equal(card.scope, 'chat');
    assert.ok(card.id.startsWith('card_'));
});

test('private cards require an explicit knower and honor exclusions', () => {
    const card = normalizeCard({
        kind: 'secret', title: 'Heir', text: 'Alice is the heir.', evidence,
        audience: 'private', knowers: ['Alice'], secretsFrom: ['Bob'],
    });
    assert.equal(isVisible(card, 'Alice'), true);
    assert.equal(isVisible(card, 'Bob'), false);
    assert.equal(isVisible(card, 'Carol'), false);
    assert.equal(isVisible(card, ''), false);
});

test('stale, archived, rejected, and superseded cards are not live', () => {
    const base = { kind: 'fact', title: 'Fact', text: 'A fact.', evidence };
    assert.equal(isLive(normalizeCard(base)), true);
    assert.equal(isLive(normalizeCard({ ...base, stale: true })), false);
    assert.equal(isLive(normalizeCard({ ...base, archived: true })), false);
    assert.equal(isLive(normalizeCard({ ...base, review: 'rejected' })), false);
    assert.equal(isLive(normalizeCard({ ...base, status: 'superseded' })), false);
});

test('visibleCards applies importance and point of view', () => {
    const publicCard = normalizeCard({ kind: 'event', title: 'Public', text: 'Public.', evidence, importance: 4 });
    const privateCard = normalizeCard({ kind: 'secret', title: 'Private', text: 'Private.', evidence, audience: 'private', knowers: ['Alice'] });
    assert.deepEqual(visibleCards([publicCard, privateCard], { pov: 'Alice' }).map(card => card.title), ['Public', 'Private']);
    assert.deepEqual(visibleCards([publicCard, privateCard], { pov: 'Bob' }).map(card => card.title), ['Public']);
    assert.deepEqual(visibleCards([publicCard], { minImportance: 5 }), []);
});

test('reconcileSupersession marks the old card when its replacement is live', () => {
    const old = normalizeCard({ id: 'old', title: 'Old', text: 'Old.', evidence });
    const next = normalizeCard({ id: 'next', title: 'New', text: 'New.', evidence });
    old.supersededBy = 'next';
    const result = reconcileSupersession([old, next]);
    assert.equal(result[0].status, 'superseded');
});

test('normalizeState drops duplicate ids and normalizes arcs', () => {
    const card = normalizeCard({ id: 'same', title: 'One', text: 'One.', evidence });
    const state = normalizeState({ cards: [card, card], arcs: [{ id: 'a', title: 'Arc', text: 'Arc.', from: 0, to: 5 }] });
    assert.equal(state.cards.length, 1);
    assert.equal(state.arcs[0].title, 'Arc');
    assert.equal(state.version, 1);
    assert.equal(state.lastExtractedIndex, -1);
});

test('normalizeArc keeps the archive flag', () => {
    assert.equal(normalizeArc({ title: 'A', text: 'B', archived: true }).archived, true);
});
test('memory types carry smart-memory durability', () => {
    const base = { title: 'X', text: 'Something durable happened.', evidence };
    assert.equal(normalizeCard({ ...base, kind: 'preference' }).expiration, 'permanent');
    assert.equal(normalizeCard({ ...base, kind: 'scene' }).expiration, 'scene');
    assert.equal(normalizeCard({ ...base, kind: 'revelation' }).expiration, 'session');
    assert.equal(normalizeCard({ ...base, kind: 'detail' }).expiration, 'session');
    assert.equal(normalizeCard({ ...base, kind: 'scene', expiration: 'permanent' }).expiration, 'permanent');
    assert.equal(normalizeCard({ ...base, kind: 'detail', importance: 9 }).importance, 3);
});

test('scene memories age out unless pinned', () => {
    const scene = normalizeCard({ kind: 'scene', title: 'Rain', text: 'Rain on the roof.', evidence, to: 10 });
    assert.equal(isExpired(scene, 30), false);
    assert.equal(isExpired(scene, 60), true);
    assert.equal(isExpired({ ...scene, pinned: true }, 60), false);
    assert.equal(isExpired(normalizeCard({ kind: 'fact', title: 'Gate', text: 'The gate is sealed.', evidence, to: 10 }), 60), false);
});

test('deleteArc leaves a tombstone that keeps the range', () => {
    const state = normalizeState({ lastArcIndex: 11, arcs: [{ id: 'a1', title: 'Arrival', text: 'They arrived at the gate.', from: 0, to: 11, cardIds: ['c1'] }] });
    const result = deleteArc(state, 'a1');
    assert.equal(result.ok, true);
    const arc = state.arcs[0];
    assert.equal(arc.deleted, true);
    assert.equal(arc.text, '');
    assert.equal(arc.deletedTitle, 'Arrival');
    assert.equal(arc.deletedWords, 5);
    assert.deepEqual(arc.cardIds, []);
    assert.equal(state.lastArcIndex, 11);
    assert.equal(deleteArc(state, 'a1').ok, false);
    assert.equal(deleteArc(state, 'missing').ok, false);
});

test('archiving a chapter is reversible and refuses deleted chapters', () => {
    const state = normalizeState({ arcs: [{ id: 'a1', title: 'A', text: 'A.', from: 0, to: 2 }] });
    assert.equal(setArcArchived(state, 'a1', true).ok, true);
    assert.equal(state.arcs[0].archived, true);
    assert.equal(setArcArchived(state, 'a1', false).ok, true);
    assert.equal(state.arcs[0].archived, false);
    deleteArc(state, 'a1');
    assert.equal(setArcArchived(state, 'a1', false).ok, false);
});

test('addArc replaces a live chapter that already covers the same range', () => {
    const state = normalizeState({ arcs: [{ id: 'old', title: 'Old', text: 'Old.', from: 0, to: 11 }] });
    const result = addArc(state, { id: 'new', title: 'New', text: 'New.', from: 0, to: 11 });
    assert.deepEqual(result.state.arcs.map(arc => arc.id), ['new']);
});

test('regenerateArc rebuilds a tombstone in place, keeping id and range', () => {
    const state = normalizeState({ lastArcIndex: 11, cards: [card()], arcs: [{ id: 'a1', title: 'Arrival', text: 'They arrived.', from: 0, to: 11 }] });
    deleteArc(state, 'a1');
    const tombstone = state.arcs[0];
    const result = regenerateArc(state, 'a1', {
        title: 'Arrival, again', text: 'They arrived at a sealed gate.', cardIds: ['c9'], characters: ['Iris'], tokens: 9,
    });
    assert.equal(result.ok, true);
    const arc = state.arcs[0];
    assert.equal(arc.id, 'a1');
    assert.equal(arc.deleted, false);
    assert.equal(arc.deletedTitle, '');
    assert.equal(arc.from, tombstone.from);
    assert.equal(arc.to, tombstone.to);
    assert.equal(arc.title, 'Arrival, again');
    assert.equal(arc.text, 'They arrived at a sealed gate.');
    assert.equal(arc.tokens, 9);
    assert.deepEqual(arc.cardIds, ['c9']);
    assert.deepEqual(arc.characters, ['Iris']);
    assert.equal(arc.review, 'auto');
    assert.equal(state.arcs.length, 1);
    assert.equal(state.lastArcIndex, 11);
});

test('regenerateArc refuses live, missing, and empty chapters', () => {
    const state = normalizeState({ arcs: [{ id: 'a1', title: 'Arrival', text: 'Text.', from: 0, to: 5 }] });
    assert.equal(regenerateArc(state, 'a1', { text: 'New.' }).ok, false);
    assert.equal(regenerateArc(state, 'missing', { text: 'New.' }).ok, false);
    deleteArc(state, 'a1');
    assert.equal(regenerateArc(state, 'a1', { text: '   ' }).ok, false);
    assert.equal(state.arcs[0].deleted, true, 'a failed regeneration must leave the tombstone alone');
    const fallback = regenerateArc(state, 'a1', { text: 'Back.', tokens: undefined });
    assert.equal(fallback.ok, true);
    assert.equal(state.arcs[0].title, 'Arrival', 'the original title is reused when none is given');
    assert.ok(state.arcs[0].tokens > 0);
});

test('a rescanned range replaces its tombstone', () => {
    const state = normalizeState({ arcs: [{ id: 'a1', title: 'Arrival', text: 'Text.', from: 0, to: 11 }] });
    deleteArc(state, 'a1');
    const result = addArc(state, { id: 'a2', title: 'Arrival again', text: 'Rescanned.', from: 0, to: 11 });
    assert.deepEqual(result.state.arcs.map(arc => arc.id), ['a2']);
    assert.equal(result.state.arcs[0].deleted, false);
});

test('deleted chapters are not selected for injection', () => {
    const arcs = normalizeState({
        arcs: [
            { id: 'a1', title: 'Opening', text: 'The gate opened.', from: 0, to: 10 },
            { id: 'a2', title: 'Middle', text: 'The gate closed.', from: 11, to: 20, deleted: true },
            { id: 'a3', title: 'Latest', text: 'The gate rusted.', from: 21, to: 30 },
        ],
    }).arcs;
    const chosen = selectArcs(arcs, 'gate', { max: 4, lastIndex: 30 });
    assert.deepEqual(chosen.map(item => item.arc.id), ['a1', 'a3']);
});

test('addCards drops cards of disabled kinds and reports them', () => {
    const state = normalizeState({});
    const candidates = [card({ id: 'keep', kind: 'event' }), card({ id: 'drop', kind: 'emotion', title: 'Grief', text: 'Quiet grief.' })];
    const result = addCards(state, candidates, { disabledKinds: ['emotion'] });
    assert.deepEqual(result.added.map(item => item.id), ['keep']);
    assert.deepEqual(result.droppedKinds, ['emotion']);
});

test('disabled kinds are excluded from scoring and injection', () => {
    const cards = normalizeState({
        cards: [
            { id: 'e', kind: 'event', title: 'Gate', text: 'The gate opened.' },
            { id: 'f', kind: 'fact', title: 'Gate rule', text: 'The gate never opens at night.' },
        ],
    }).cards;
    assert.equal(scoreCards(cards, 'gate', {}).length, 2);
    assert.deepEqual(scoreCards(cards, 'gate', { disabledKinds: ['fact'] }).map(item => item.card.id), ['e']);
    const injection = buildInjection({
        context: { chat: [{ mes: 'The gate again.' }] },
        state: normalizeState({ cards }),
        settings: { disabledKinds: ['fact'], maxInjectTokens: 900, maxCards: 8 },
    });
    assert.doesNotMatch(injection.text, /never opens at night/);
});

test('disabled kinds normalize to known kinds only', () => {
    assert.deepEqual(normalizeDisabledKinds(['fact', 'fact', 'bogus', 'SECRET']), ['fact', 'secret']);
    assert.deepEqual(normalizeSettings({ disabledKinds: ['fact'] }).disabledKinds, ['fact']);
    assert.deepEqual(normalizeSettings({ disabledKinds: 'fact' }).disabledKinds, []);
    assert.equal(isKindEnabled('fact', []), true);
    assert.equal(isKindEnabled('fact', ['fact']), false);
});

