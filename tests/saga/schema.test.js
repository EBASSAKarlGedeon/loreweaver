import test from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_SETTINGS, isExpired, isLive, isVisible, normalizeArc, normalizeCard, normalizeSettings,
    normalizeState, reconcileSupersession, visibleCards,
} from '../../public/scripts/extensions/saga/src/schema.js';

const evidence = [{ message: 2, quote: 'The gate is sealed.', exact: true }];

test('settings are clamped and defaulted', () => {
    const settings = normalizeSettings({ autoEvery: 1, maxInjectTokens: 99999, pov: 'Alice' });
    assert.equal(settings.autoEvery, 2);
    assert.equal(settings.maxInjectTokens, 4000);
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
