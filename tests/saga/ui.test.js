import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { editorHtml, filteredCards, overlayHtml } from '../../public/scripts/extensions/saga/src/ui/overlay.js';
import { normalizeCard, normalizeState } from '../../public/scripts/extensions/saga/src/schema.js';

function state() {
    return normalizeState({
        cards: [
            normalizeCard({
                id: 'event', kind: 'event', title: 'Gate', text: 'The gate opens.',
                evidence: [{ message: 2, quote: 'gate opens', exact: true }], importance: 4,
            }),
            normalizeCard({
                id: 'draft', kind: 'fact', title: '<script>alert(1)</script>', text: 'A fact.', review: 'new',
                evidence: [{ message: 3, quote: 'fact', exact: true }],
            }),
        ],
        arcs: [{ id: 'a1', title: 'Arrival', text: 'They arrived.', from: 0, to: 2 }],
    });
}

function view(overrides = {}) {
    return {
        tab: 'story', query: '', kind: 'all', filter: 'live', pov: 'auto', povNames: ['Alice', 'Bob'],
        busy: false, editing: null, status: '', ...overrides,
    };
}

function injection() {
    return {
        text: 'Earlier in the story:\n- They arrived.', tokens: 9, budget: 900, dropped: 1,
        sections: [{ label: 'Earlier in the story', id: 'arcs', text: '- They arrived.', tokens: 5 }],
        cards: [{ id: 'event', title: 'Gate', reasons: 'title term matched', score: 4.2, private: false }],
        arcs: [{ id: 'a1', title: 'Arrival', reasons: 'story opening' }],
    };
}

test('story tab shows chapters, cards, and tab counts', () => {
    const html = overlayHtml({ state: state(), view: view(), injection: injection(), settings: {}, owner: { label: 'Alice' }, profileLabel: 'Nemotron' });
    assert.match(html, /data-tab='story'/);
    assert.match(html, /data-tab='review'/);
    assert.match(html, /Arrival/);
    assert.match(html, /The gate opens\./);
    assert.match(html, /data-action='close'/);
});

test('search and kind filters narrow the card list', () => {
    assert.deepEqual(filteredCards(state(), { query: 'gate' }).map(card => card.id), ['event']);
    assert.deepEqual(filteredCards(state(), { kind: 'fact' }).map(card => card.id), ['draft']);
    assert.deepEqual(filteredCards(state(), { filter: 'new' }).map(card => card.id), ['draft']);
});

test('user text is escaped in cards and the editor', () => {
    const html = overlayHtml({ state: state(), view: view(), injection: injection(), settings: {} });
    assert.doesNotMatch(html, /<script>alert/);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('editor exposes private knowers and secret exclusions', () => {
    const html = editorHtml(normalizeCard({ kind: 'secret', title: 'Heir', text: 'Alice is the heir.' }));
    assert.match(html, /name='knowers'/);
    assert.match(html, /name='secretsFrom'/);
    assert.match(html, /name='audience'/);
    assert.match(html, /name='expiration'/);
    assert.match(html, /name='importance'[^>]*max='3'/);
    assert.match(html, /<option value='permanent' selected>/);
    assert.match(html, /data-saga-form='editor'/);
});

test('recall tab renders the exact block and the reasons', () => {
    const html = overlayHtml({ state: state(), view: view({ tab: 'recall' }), injection: injection(), settings: {} });
    assert.match(html, /Exactly what is injected/);
    assert.match(html, /Earlier in the story:/);
    assert.match(html, /title term matched/);
    assert.match(html, /1 more candidate/);
});

test('stylesheet keeps the overlay usable on phones', () => {
    const css = readFileSync(new URL('../../public/scripts/extensions/saga/style.css', import.meta.url), 'utf8');
    assert.match(css, /#saga-root/);
    assert.match(css, /100dvh/);
    assert.match(css, /@media/);
    assert.match(css, /overflow-x:\s*auto/);
});
