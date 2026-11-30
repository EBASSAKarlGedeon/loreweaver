import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInjection, emptyInjection, povOptions, resolvePov } from '../../public/scripts/extensions/saga/src/context.js';
import { normalizeCard, normalizeState } from '../../public/scripts/extensions/saga/src/schema.js';

function card(overrides) {
    return normalizeCard({
        kind: 'event', title: 'Gate opens', text: 'Alice opens the sealed gate with the old word.',
        evidence: [{ message: 3, quote: 'the gate opens', exact: true }], importance: 4,
        ...overrides,
    });
}

function fixture() {
    const cards = [
        card({ id: 'event', title: 'The sealed gate', text: 'Alice speaks ash and the old gate opens for the company.' }),
        card({ id: 'fact', kind: 'fact', title: 'The ash word', text: 'The word ash is the only key to the sealed gate.' }),
        card({ id: 'thread', kind: 'thread', status: 'open', title: 'The missing map', text: 'The map to the lower vault is still missing.' }),
        card({ id: 'secret', kind: 'secret', audience: 'private', knowers: ['Alice'], title: 'The heir', text: 'Alice is the hidden heir of the gate wardens.' }),
        card({ id: 'bob', kind: 'secret', audience: 'private', knowers: ['Bob'], title: 'Bob oath', text: 'Bob swore to hide the broken crown.' }),
    ];
    const arcs = [
        { id: 'a1', title: 'Arrival', text: 'The company reaches the sealed gate and Alice recognizes the warden mark.', from: 0, to: 3 },
        { id: 'a2', title: 'Opening', text: 'Alice speaks the old word and the gate opens; the company enters the lower hall.', from: 4, to: 8 },
    ];
    return normalizeState({ cards, arcs });
}

function context() {
    return {
        chat: [
            { is_user: true, name: 'You', mes: 'We reach the sealed gate.' },
            { is_user: false, name: 'Alice', mes: 'I know the old word for this gate.' },
            { is_user: true, name: 'You', mes: 'Then open it.' },
            { is_user: false, name: 'Alice', mes: 'Ash. The gate opens.' },
        ],
        characters: [{ name: 'Alice' }, { name: 'Bob' }],
    };
}

test('resolvePov follows the latest assistant speaker', () => {
    assert.equal(resolvePov(context(), { pov: 'auto' }), 'Alice');
    assert.equal(resolvePov(context(), { pov: 'public' }), '');
    assert.equal(resolvePov(context(), { pov: 'Bob' }), 'Bob');
});

test('povOptions includes characters and speakers once', () => {
    assert.deepEqual(povOptions(context()), ['Alice', 'Bob']);
});

test('injection includes public facts and only the current point of view', () => {
    const injection = buildInjection({
        context: context(), state: fixture(),
        settings: { maxInjectTokens: 700, arcBudgetPct: 45, maxCards: 8, minImportance: 1 },
    });
    assert.equal(injection.pov, 'Alice');
    assert.match(injection.text, /Earlier in the story:/);
    assert.match(injection.text, /Still unresolved:/);
    assert.match(injection.text, /What remains true:/);
    assert.match(injection.text, /What Alice knows:/);
    assert.match(injection.text, /hidden heir/);
    assert.doesNotMatch(injection.text, /broken crown/);
    assert.ok(injection.tokens <= injection.budget);
});

test('core promises are injected even when the query does not mention them', () => {
    const state = fixture();
    state.cards.push(card({
        id: 'promise', kind: 'promise', importance: 3, status: 'open',
        title: 'Bring the compass home',
        text: 'Mara promised Enna she would bring the compass home no matter what.',
    }));
    const injection = buildInjection({
        context: context(), state,
        settings: { maxInjectTokens: 260, arcBudgetPct: 40, maxCards: 8, minImportance: 1 },
    });
    assert.match(injection.text, /Promises and debts:/);
    assert.match(injection.text, /Bring the compass home/);
    assert.ok(injection.tokens <= injection.budget);
});

test('public mode hides every private card', () => {
    const injection = buildInjection({
        context: context(), state: fixture(),
        settings: { pov: 'public', maxInjectTokens: 700, maxCards: 8 },
    });
    assert.equal(injection.pov, '');
    assert.doesNotMatch(injection.text, /hidden heir/);
    assert.doesNotMatch(injection.text, /What Alice knows/);
    assert.ok(injection.cards.every(item => !item.private));
});

test('small budgets never overrun', () => {
    const injection = buildInjection({
        context: context(), state: fixture(),
        settings: { maxInjectTokens: 220, arcBudgetPct: 60, maxCards: 8 },
    });
    assert.ok(injection.tokens <= injection.budget, `${injection.tokens} > ${injection.budget}`);
});

test('the same state and query produce a stable block', () => {
    const settings = { maxInjectTokens: 700, arcBudgetPct: 45, maxCards: 8 };
    const first = buildInjection({ context: context(), state: fixture(), settings });
    const second = buildInjection({ context: context(), state: fixture(), settings });
    assert.equal(first.text, second.text);
});

test('empty injection follows the configured budget', () => {
    const injection = emptyInjection({ maxInjectTokens: 640 });
    assert.equal(injection.text, '');
    assert.equal(injection.budget, 640);
});
test('old scene memories expire unless pinned', () => {
    const chat = Array.from({ length: 60 }, (_, index) => ({ name: 'Alice', mes: `Filler beat ${index}.` }));
    const scene = card({ id: 'rain', kind: 'scene', title: 'Old rain', text: 'Rain soaked the empty gate.', from: 0, to: 0 });
    const state = normalizeState({ cards: [scene] });
    const injection = buildInjection({
        context: { chat, characters: [{ name: 'Alice' }] },
        state,
        settings: { maxInjectTokens: 700, arcBudgetPct: 45, maxCards: 8, minImportance: 1 },
    });
    assert.doesNotMatch(injection.text, /Old rain/);
    const pinned = buildInjection({
        context: { chat, characters: [{ name: 'Alice' }] },
        state: normalizeState({ cards: [{ ...scene, pinned: true }] }),
        settings: { maxInjectTokens: 700, arcBudgetPct: 45, maxCards: 8, minImportance: 1 },
    });
    assert.match(pinned.text, /Old rain/);
});
