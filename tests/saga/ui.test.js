import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { editorHtml, filteredCards, overlayHtml } from '../../public/scripts/extensions/saga/src/ui/overlay.js';
import { CARD_KINDS, normalizeCard, normalizeState } from '../../public/scripts/extensions/saga/src/schema.js';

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
        tab: 'memories', query: '', kind: 'all', filter: 'live', pov: 'auto', povNames: ['Alice', 'Bob'],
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

test('chapters and memories render as separate tabs', () => {
    const memories = overlayHtml({ state: state(), view: view(), injection: injection(), settings: {}, owner: { label: 'Alice' }, profileLabel: 'Nemotron' });
    assert.match(memories, /data-tab='chapters'/);
    assert.match(memories, /data-tab='memories'/);
    assert.match(memories, /data-tab='review'/);
    assert.match(memories, /The gate opens\./);
    assert.doesNotMatch(memories, /They arrived\./);
    assert.match(memories, /data-action='close'/);

    const chapters = overlayHtml({ state: state(), view: view({ tab: 'chapters' }), injection: injection(), settings: {} });
    assert.match(chapters, /They arrived\./);
    assert.match(chapters, /Chapters<\/h3>/);
    assert.doesNotMatch(chapters, /The gate opens\./);
});

test('legacy story tab falls back to the memories view', () => {
    const html = overlayHtml({ state: state(), view: view({ tab: 'story' }), injection: injection(), settings: {} });
    assert.match(html, /class='saga-tab is-active' data-tab='memories'/);
    assert.match(html, /The gate opens\./);
    assert.doesNotMatch(html, /They arrived\./);
});

test('memory kind badges carry a per-kind colour class', () => {
    const html = overlayHtml({ state: state(), view: view(), injection: injection(), settings: {} });
    assert.match(html, /saga-badge--kind-event/);
    assert.match(html, /saga-badge--kind-fact/);
});

test('kind spotlight chips show counts and reflect the active filter', () => {
    const html = overlayHtml({ state: state(), view: view(), injection: injection(), settings: {} });
    assert.match(html, /class='saga-kind-chips'/);
    assert.match(html, /data-kind='all' aria-pressed='true'/);
    assert.match(html, /data-kind='event' aria-pressed='false'/);
    assert.match(html, /<b>2<\/b>/);

    const filtered = overlayHtml({ state: state(), view: view({ kind: 'fact' }), injection: injection(), settings: {} });
    assert.match(filtered, /class='saga-kind-chip is-active' data-kind='fact' aria-pressed='true'/);
    assert.doesNotMatch(filtered, /The gate opens\./);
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

test('every memory kind has its own badge colour', () => {
    const css = readFileSync(new URL('../../public/scripts/extensions/saga/style.css', import.meta.url), 'utf8');
    for (const kind of CARD_KINDS) {
        assert.match(css, new RegExp(`\\.saga-badge--kind-${kind}(?:,|\\s*\\{)`), `missing badge colour for ${kind}`);
    }
});

test('timeline rail and sticky filter bar are styled', () => {
    const css = readFileSync(new URL('../../public/scripts/extensions/saga/style.css', import.meta.url), 'utf8');
    assert.match(css, /\.saga-arcs::before/);
    assert.match(css, /\.saga-arc::before/);
    assert.match(css, /\.saga-memory-section \.saga-toolbar \{[^}]*position:\s*sticky/s);
    assert.match(css, /\.saga-kind-chip\.is-active/);
    assert.match(css, /\.saga-kind-chip\.is-active:focus-visible\s*\{/);
});
