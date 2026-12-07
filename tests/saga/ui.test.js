import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { arcEditorHtml, editorHtml, filteredCards, kindManagerHtml, overlayHtml } from '../../public/scripts/extensions/saga/src/ui/overlay.js';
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

test('settings allow a larger context budget for long stories', () => {
    const html = readFileSync(new URL('../../public/scripts/extensions/saga/settings.html', import.meta.url), 'utf8');
    assert.match(html, /id='saga-set-budget'[^>]*max='16384'/);
    assert.match(html, /id='saga-set-budget'[^>]*step='1'/);
});

test('every memory kind has its own badge colour', () => {
    const css = readFileSync(new URL('../../public/scripts/extensions/saga/style.css', import.meta.url), 'utf8');
    for (const kind of CARD_KINDS) {
        assert.match(css, new RegExp(`\\.saga-badge--kind-${kind}(?:,|\\s*\\{)`), `missing badge colour for ${kind}`);
    }
});

test('a chapter card offers Edit, Archive, and Delete', () => {
    const html = overlayHtml({ state: state(), view: view({ tab: 'chapters' }), injection: injection(), settings: {} });
    assert.match(html, /data-action='arc-edit' data-id='a1'>Edit</);
    assert.match(html, /data-action='arc-archive' data-id='a1'>Archive</);
    assert.match(html, /data-action='arc-delete' data-id='a1'>Delete</);
});

test('archived chapters are listed separately and can be unarchived', () => {
    const base = { cards: [], arcs: [{ id: 'a1', title: 'Arrival', text: 'They arrived.', from: 0, to: 2, archived: true }] };
    const hidden = overlayHtml({ state: normalizeState(base), view: view({ tab: 'chapters' }), injection: injection(), settings: {} });
    assert.match(hidden, /Archived chapters \(1\)/);
    assert.doesNotMatch(hidden, /data-action='arc-unarchive'/);
    assert.doesNotMatch(hidden, /data-action='arc-delete'/);
    const open = overlayHtml({ state: normalizeState(base), view: view({ tab: 'chapters', archivedOpen: true }), injection: injection(), settings: {} });
    assert.match(open, /data-action='arc-unarchive' data-id='a1'>Unarchive</);
    assert.doesNotMatch(open, /They arrived\./);
});

test('deleted chapters show a tombstone with regenerate', () => {
    const buried = normalizeState({
        cards: [],
        arcs: [{ id: 'a1', title: 'Arrival', text: 'They arrived.', from: 0, to: 2, deleted: true, deletedTitle: 'Arrival', deletedWords: 2 }],
    });
    const closed = overlayHtml({ state: buried, view: view({ tab: 'chapters' }), injection: injection(), settings: {} });
    assert.match(closed, /Deleted chapters \(1\)/);
    assert.doesNotMatch(closed, /data-action='arc-regenerate'/);
    const open = overlayHtml({ state: buried, view: view({ tab: 'chapters', deletedOpen: true }), injection: injection(), settings: {} });
    assert.match(open, /data-action='arc-regenerate' data-id='a1'[^>]*>Regenerate</);
    assert.doesNotMatch(open, /arc-delete-undo/);
    assert.match(open, /saga-arc--deleted/);
    assert.match(open, /Arrival/);
    assert.match(open, /messages 1–3/);
    assert.match(open, /messages 1–3/);
    assert.doesNotMatch(open, /They arrived\./);
    const busy = overlayHtml({ state: buried, view: view({ tab: 'chapters', deletedOpen: true, regenerating: 'a1' }), injection: injection(), settings: {} });
    assert.match(busy, /data-action='arc-regenerate' data-id='a1' disabled title=/);
    assert.match(busy, /Regenerating…/);
});

test('the chapter editor is a form with save and delete', () => {
    const arc = normalizeState({ arcs: [{ id: 'a1', title: 'Arrival', text: 'They arrived.', from: 0, to: 2 }] }).arcs[0];
    const html = arcEditorHtml(arc);
    assert.match(html, /data-saga-form='arc'/);
    assert.match(html, /name='title'[^>]*value='Arrival'/);
    assert.match(html, /name='text'[^>]*>They arrived\.</);
    assert.match(html, /<button type='submit'>Save chapter</);
    assert.match(html, /data-action='arc-delete' data-id='a1'/);
    assert.match(html, /data-action='arc-editor-cancel'/);
});

test('memory editor can delete and archive the card', () => {
    const html = editorHtml(normalizeCard({ id: 'c1', kind: 'event', title: 'Gate', text: 'Open.' }));
    assert.match(html, /data-action='card-delete' data-id='c1'/);
    assert.match(html, /data-action='card-archive' data-id='c1'>Archive</);
    const fresh = editorHtml(null, { isNew: true });
    assert.match(fresh, /data-action='card-delete'[^>]*disabled/);
    assert.match(fresh, /data-action='card-archive'[^>]*disabled/);
});

test('kind chips expose a manager and mark disabled kinds', () => {
    const html = overlayHtml({ state: state(), view: view(), injection: injection(), settings: { disabledKinds: ['fact'] } });
    assert.match(html, /data-action='manage-kinds'/);
    assert.match(html, /1 kind off/);
    assert.match(html, /class='saga-kind-chip is-off' data-kind='fact' aria-pressed='false' aria-disabled='true'/);
    assert.match(html, /<span>Fact<\/span>/);
    assert.match(html, /aria-disabled='true' title='Fact is turned off in Memory kinds'/);
    assert.doesNotMatch(html, /A fact\./);
});

test('kind manager lists every kind with a toggle and a delete', () => {
    const html = kindManagerHtml(state(), []);
    for (const kind of CARD_KINDS) {
        assert.match(html, new RegExp(`name='enabled' data-kind='${kind}'`), `missing toggle for ${kind}`);
        assert.match(html, new RegExp(`data-action='kind-delete' data-kind='${kind}'(?: |>)`), `missing delete for ${kind}`);
    }
    assert.match(html, /data-action='kinds-done'/);
    assert.match(html, /data-kind='event'[^>]* aria-label='Delete Event memories'>Delete</);
    assert.match(html, /data-action='kind-delete' data-kind='world'[^>]* disabled>/);
    const off = kindManagerHtml(state(), ['event']);
    assert.doesNotMatch(off, /name='enabled' data-kind='event' checked/);
    assert.match(off, /1 kind off/);
    const on = kindManagerHtml(state(), []);
    assert.match(on, /All 16 kinds on/);
    assert.doesNotMatch(on, /class='saga-kind-row is-off'/);
});

test('editor and review respect disabled kinds', () => {
    const html = editorHtml(normalizeCard({ id: 'c1', kind: 'fact', title: 'Gate', text: 'Open.' }), { disabledKinds: ['event'] });
    assert.doesNotMatch(html, /<option value='event'/);
    assert.match(html, /<option value='fact' selected>/);
    const review = overlayHtml({ state: state(), view: view({ tab: 'review' }), injection: injection(), settings: { disabledKinds: ['fact'] } });
    assert.doesNotMatch(review, /A fact\./);
});
test('timeline rail and sticky filter bar are styled', () => {
    const css = readFileSync(new URL('../../public/scripts/extensions/saga/style.css', import.meta.url), 'utf8');
    assert.match(css, /\.saga-arcs::before/);
    assert.match(css, /\.saga-arc::before/);
    assert.match(css, /\.saga-memory-section \.saga-toolbar \{[^}]*position:\s*sticky/s);
    assert.match(css, /\.saga-kind-chip\.is-active/);
    assert.match(css, /\.saga-kind-chip\.is-active:focus-visible\s*\{/);
});
