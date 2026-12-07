// Pure HTML builders for the overlay. The index wires events; keeping the
// markup here makes the layout testable without a live SillyTavern tab.

import {
    CARD_KINDS, CARD_STATUS, EXPIRATIONS, KIND_EXPIRATION, isKindEnabled, kindDescription, kindLabel,
} from '../schema.js';
import { escapeHtml, formatRange, truncate } from '../util.js';

const TABS = [
    { id: 'chapters', label: 'Chapters' },
    { id: 'memories', label: 'Memories' },
    { id: 'review', label: 'Review' },
    { id: 'recall', label: 'Recall' },
    { id: 'about', label: 'About' },
];

// Kind labels live in schema.js so settings, prompts, and the overlay agree.
const KIND_LABEL = Object.fromEntries(CARD_KINDS.map(kind => [kind, kindLabel(kind)]));

function badge(text, tone = '') {
    return `<span class='saga-badge${tone ? ` saga-badge--${tone}` : ''}'>${escapeHtml(text)}</span>`;
}

function importance(value) {
    const level = Math.max(1, Math.min(3, Number(value) || 1));
    const filled = '●'.repeat(level);
    const empty = '○'.repeat(3 - level);
    return `<span class='saga-importance' title='Importance ${level} of 3'>${filled}${empty}</span>`;
}

function cardBadges(card) {
    const out = [badge(KIND_LABEL[card.kind] || card.kind, `kind-${card.kind}`)];
    if (card.pinned) out.push(badge('Pinned', 'pin'));
    if (card.review === 'new') out.push(badge('Review', 'warn'));
    if (card.stale) out.push(badge('Stale', 'bad'));
    if (card.archived) out.push(badge('Archived', 'muted'));
    if (card.audience === 'private') out.push(badge('Private', 'private'));
    if (card.expiration && card.expiration !== 'permanent') out.push(badge(card.expiration === 'scene' ? 'Scene-bound' : 'Session-bound', 'muted'));
    if (card.status === 'open') out.push(badge('Open', 'open'));
    if (card.status === 'resolved') out.push(badge('Resolved', 'muted'));
    if (card.status === 'superseded') out.push(badge('Superseded', 'muted'));
    return out.join('');
}

function cardEvidence(card) {
    if (!card.evidence?.length) return '<span class=\'saga-muted\'>Manually recorded</span>';
    return card.evidence.map(item =>
        `<button type='button' class='saga-evidence' data-action='jump' data-message='${item.message}' title='${escapeHtml(truncate(item.quote || '', 160))}'>Message ${item.message + 1}${item.exact === false ? ' ~' : ''}</button>`,
    ).join(' ');
}

export function cardHtml(card, { compact = false } = {}) {
    const meta = [
        formatRange(card.from, card.to),
        card.location ? `at ${card.location}` : '',
        card.participants.length ? card.participants.join(', ') : '',
        card.audience === 'private' && card.knowers.length ? `known to ${card.knowers.join(', ')}` : '',
    ].filter(Boolean).join(' · ');
    return `
        <article class='saga-card${card.stale ? ' is-stale' : ''}${card.pinned ? ' is-pinned' : ''}' data-card-id='${escapeHtml(card.id)}'>
            <div class='saga-card-top'>
                <div class='saga-card-badges'>${cardBadges(card)}</div>
                ${importance(card.importance)}
            </div>
            <h4 class='saga-card-title'>${escapeHtml(card.title)}</h4>
            <p class='saga-card-text'>${escapeHtml(card.text)}</p>
            <div class='saga-card-meta'>${escapeHtml(meta)}</div>
            ${compact ? '' : `<div class='saga-card-evidence'>${cardEvidence(card)}</div>`}
            <div class='saga-card-actions'>
                <button type='button' data-action='edit' data-id='${escapeHtml(card.id)}'>Edit</button>
                <button type='button' data-action='pin' data-id='${escapeHtml(card.id)}'>${card.pinned ? 'Unpin' : 'Pin'}</button>
                ${card.review === 'new' ? `<button type='button' data-action='approve' data-id='${escapeHtml(card.id)}'>Approve</button>` : ''}
                <button type='button' data-action='promote' data-id='${escapeHtml(card.id)}' title='Keep this memory for the same character or group in other chats'>Cross-chat</button>
                <button type='button' data-action='archive' data-id='${escapeHtml(card.id)}'>Archive</button>
            </div>
        </article>`;
}

export function arcHtml(arc, { compact = false, busy = false } = {}) {
    const id = escapeHtml(arc.id);
    const range = escapeHtml(formatRange(arc.from, arc.to));
    if (arc.deleted) {
        // deleteArc records the original word count on the tombstone.
        const words = Math.max(0, Number(arc.deletedWords) || 0);
        return `
        <article class='saga-arc saga-arc--deleted' data-arc-id='${id}'>
            <div class='saga-arc-head'>
                <div><span class='saga-badge saga-badge--arc saga-badge--deleted'>Deleted</span> <strong>${escapeHtml(arc.deletedTitle || arc.title || 'Chapter')}</strong></div>
                <span class='saga-muted'>${range}${words ? ` · was ${words} words` : ''}</span>
            </div>
            <p class='saga-muted'>No longer recalled. Regenerate re-reads ${range} and writes a fresh chapter in its place; the next rollup may fold the range into a later chapter instead.</p>
            <div class='saga-card-actions'>
                <button type='button' data-action='arc-regenerate' data-id='${id}'${busy ? ' disabled' : ''} title='Re-read this range and write the chapter again'>${busy ? 'Regenerating…' : 'Regenerate'}</button>
            </div>
        </article>`;
    }
    if (compact) {
        return `
        <article class='saga-arc is-archived' data-arc-id='${id}'>
            <div class='saga-arc-head'>
                <div><span class='saga-badge saga-badge--arc'>Chapter</span> <strong>${escapeHtml(arc.title)}</strong></div>
                <span class='saga-muted'>${range} · archived</span>
            </div>
            <div class='saga-card-actions'>
                <button type='button' data-action='arc-unarchive' data-id='${id}'>Unarchive</button>
            </div>
        </article>`;
    }
    return `
        <article class='saga-arc${arc.stale ? ' is-stale' : ''}' data-arc-id='${id}'>
            <div class='saga-arc-head'>
                <div><span class='saga-badge saga-badge--arc'>Chapter</span> <strong>${escapeHtml(arc.title)}</strong></div>
                <span class='saga-muted'>${range} · ${arc.tokens || 0} tok</span>
            </div>
            <p>${escapeHtml(arc.text)}</p>
            <div class='saga-card-actions'>
                <button type='button' data-action='arc-edit' data-id='${id}'>Edit</button>
                <button type='button' data-action='arc-archive' data-id='${id}'>Archive</button>
                <button type='button' class='saga-danger' data-action='arc-delete' data-id='${id}'>Delete</button>
                ${arc.stale ? badge('Stale — rebuild', 'bad') : ''}
            </div>
        </article>`;
}

export function filteredCards(state, view) {
    const query = String(view.query || '').trim().toLowerCase();
    const kind = view.kind || 'all';
    const filter = view.filter || 'all';
    return [...state.cards]
        .filter(card => {
            if (filter === 'new' && card.review !== 'new') return false;
            if (filter === 'stale' && !card.stale) return false;
            if (filter === 'pinned' && !card.pinned) return false;
            if (filter === 'private' && card.audience !== 'private') return false;
            if (filter === 'open' && card.status !== 'open') return false;
            if (filter === 'archived' && !card.archived) return false;
            if (filter !== 'archived' && card.archived) return false;
            if (kind !== 'all' && card.kind !== kind) return false;
            if (!query) return true;
            return `${card.title} ${card.text} ${card.participants.join(' ')} ${card.location} ${card.keywords.join(' ')}`
                .toLowerCase().includes(query);
        })
        .sort((a, b) => (b.from - a.from) || String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function summaryRow(state) {
    const newCount = state.cards.filter(card => !card.archived && card.review === 'new').length;
    const staleCount = state.cards.filter(card => !card.archived && card.stale).length;
    return `
        <div class='saga-summary-row'>
            <span><strong>${state.cards.filter(card => !card.archived).length}</strong> memories</span>
            <span><strong>${state.arcs.filter(arc => !arc.archived && !arc.stale).length}</strong> chapters</span>
            <span><strong>${newCount}</strong> to review</span>
            <span><strong>${staleCount}</strong> stale</span>
        </div>`;
}

function sectionHead({ eyebrow, title, description, pill }) {
    return `
        <header class='saga-section-head'>
            <div>
                <p class='saga-eyebrow'>${escapeHtml(eyebrow)}</p>
                <h3>${escapeHtml(title)}</h3>
                <p class='saga-section-copy'>${escapeHtml(description)}</p>
            </div>
            <span class='saga-pill'>${escapeHtml(pill)}</span>
        </header>`;
}

function chipParts(kind, label, count, { active = false, off = false } = {}) {
    const name = escapeHtml(label);
    const hint = off ? `${name} is turned off in Memory kinds` : `Filter by ${name}`;
    return `<button type='button' id='saga-kind-${kind}' class='saga-kind-chip${active ? ' is-active' : ''}${off ? ' is-off' : ''}'`
        + ` data-kind='${kind}' aria-pressed='${active}' aria-disabled='${off}' title='${hint}'>`
        + `<span class='saga-kind-chip-dot' aria-hidden='true'></span><span>${name}</span><b>${count}</b></button>`;
}

function kindChips(baseCards, view, disabledKinds = []) {
    const counts = new Map(CARD_KINDS.map(kind => [kind, 0]));
    for (const card of baseCards) counts.set(card.kind, (counts.get(card.kind) || 0) + 1);
    const offList = Array.isArray(disabledKinds) ? disabledKinds : [];
    const chipDisabled = kind => !isKindEnabled(kind, disabledKinds);
    const kinds = CARD_KINDS.filter(kind => counts.get(kind) || view.kind === kind);
    const chip = (kind, label, count) => {
        const off = kind !== 'all' && chipDisabled(kind);
        const active = view.kind === kind;
        // Kept inline: the chip markup is one contiguous template literal.
        const hint = off ? `${escapeHtml(label)} is turned off in Memory kinds` : `Filter by ${escapeHtml(label)}`;
        return `<button type='button' id='saga-kind-${kind}' class='saga-kind-chip${active ? ' is-active' : ''}${off ? ' is-off' : ''}'`
            + ` data-kind='${kind}' aria-pressed='${active}' aria-disabled='${off}' title='${hint}'>`
            + `<span class='saga-kind-chip-dot' aria-hidden='true'></span><span>${escapeHtml(label)}</span><b>${count}</b></button>`;
    };
    const offCount = offList.length;
    const manage = offCount
        ? `<button type='button' class='saga-kind-manage is-warn' data-action='manage-kinds' title='${offCount} of ${CARD_KINDS.length} memory kinds are turned off'>${offCount} kind${offCount === 1 ? '' : 's'} off<span aria-hidden='true'>⚙</span></button>`
        : `<button type='button' class='saga-kind-manage' data-action='manage-kinds' title='Turn memory kinds on or off'>Kinds<span aria-hidden='true'>⚙</span></button>`;
    const chips = `<div class='saga-kind-chips' role='group' aria-label='Filter memories by kind'>`
        + `${chip('all', 'All', baseCards.length)}${kinds.map(kind => chip(kind, KIND_LABEL[kind] || kind, counts.get(kind))).join('')}`
        + `</div>`;
    return `<div class='saga-kind-strip'>${chips}${manage}</div>`;
}

function chaptersView(state, view) {
    const view0 = view || {};
    const active = [...state.arcs].filter(arc => !arc.archived && !arc.deleted).sort((a, b) => b.from - a.from);
    const archived = [...state.arcs].filter(arc => arc.archived && !arc.deleted).sort((a, b) => b.from - a.from);
    const deleted = [...state.arcs].filter(arc => arc.deleted).sort((a, b) => b.from - a.from);
    const arcs = active;
    const tokens = arcs.reduce((sum, arc) => sum + (Number(arc.tokens) || 0), 0);
    const head = sectionHead({
        eyebrow: 'Public chronology',
        title: 'Chapters',
        description: 'Rolling summaries of what the chat has already established. Chapters are public, chronological, and safe to recall in any scene.',
        pill: `${arcs.length} chapters · ${tokens} tok`,
    });
    const empty = active.length
        ? ''
        : (state.arcs.length
            ? `No active chapters.${archived.length ? ' Archived chapters can be unarchived below.' : ''}${deleted.length && !archived.length ? ' Deleted chapters are listed below and can be regenerated.' : ''}`
            : 'No chapters yet. Scan a few messages and Saga will close the first chapter.');
    const toolbar = (archived.length || deleted.length)
        ? `<div class='saga-toolbar saga-chapter-toolbar'>
            ${archived.length ? `<button type='button' data-action='chapters-archived' aria-pressed='${view0.archivedOpen ? 'true' : 'false'}'>Archived chapters (${archived.length})</button>` : ''}
            ${deleted.length ? `<button type='button' data-action='chapters-deleted' aria-pressed='${view0.deletedOpen ? 'true' : 'false'}'>Deleted chapters (${deleted.length})</button>` : ''}
        </div>`
        : '';
    const archivedPanel = view0.archivedOpen && archived.length
        ? `<section class='saga-section saga-archived-section'>
            <h4>Archived chapters</h4>
            <p class='saga-help'>Archived chapters stay in the chat but are not recalled. Unarchive sends one back into the story memory.</p>
            <div class='saga-arcs'>${archived.map(arc => arcHtml(arc, { compact: true })).join('')}</div>
        </section>`
        : '';
    const deletedPanel = view0.deletedOpen && deleted.length
        ? `<section class='saga-section saga-archived-section'>
            <h4>Deleted chapters</h4>
            <p class='saga-help'>A deleted chapter keeps its range and title so it can be regenerated. Regenerate re-reads those messages and writes a fresh chapter over the same range with the memories you have now.</p>
            <div class='saga-arcs'>${deleted.map(arc => arcHtml(arc, { busy: view0.regenerating === arc.id })).join('')}</div>
        </section>`
        : '';
    return `
        ${summaryRow(state)}
        <section class='saga-section saga-chapter-section'>
            ${head}
            ${toolbar}
            ${arcs.length ? `<div class='saga-arcs'>${arcs.map(arc => arcHtml(arc)).join('')}</div>` : `<p class='saga-empty'>${empty}</p>`}
            ${archivedPanel}
            ${deletedPanel}
        </section>`;
}

function memoriesView(state, view, disabledKinds = []) {
    const cards = filteredCards(state, view).filter(card => isKindEnabled(card.kind, disabledKinds));
    // Counts stay honest for disabled kinds: the chip is dimmed, not dropped.
    const baseCards = filteredCards(state, { ...view, kind: 'all' });
    const shown = cards.slice(0, 150);
    const kindCount = new Set(cards.map(card => card.kind)).size;
    const head = sectionHead({
        eyebrow: 'Typed record',
        title: 'Memories',
        description: 'Evidence-backed events, facts, promises, threads, and private knowledge. Filter by kind or review state; each card is editable.',
        pill: cards.length > shown.length ? `showing ${shown.length} of ${cards.length}` : `${kindCount} of 16 kinds`,
    });
    const empty = state.cards.some(card => !card.archived)
        ? 'No memories match these filters. Try All kinds, or clear the search.'
        : 'No memories yet. Scan the chat to capture events, promises, facts, and private knowledge as the story moves.';
    return `
        ${summaryRow(state)}
        <section class='saga-section saga-memory-section'>
            ${head}
            ${kindChips(baseCards, view, disabledKinds)}
            <div class='saga-toolbar'>
                <input id='saga-search' class='text_pole' type='search' placeholder='Search memories…' value='${escapeHtml(view.query)}'>
                <select id='saga-kind' class='text_pole'>${['all', ...CARD_KINDS].map(kind => `<option value='${kind}'${view.kind === kind ? ' selected' : ''}>${kind === 'all' ? 'All kinds' : (KIND_LABEL[kind] || kind)}</option>`).join('')}</select>
                <select id='saga-filter' class='text_pole'>${[['all', 'All'], ['new', 'Review'], ['stale', 'Stale'], ['pinned', 'Pinned'], ['open', 'Open'], ['private', 'Private'], ['archived', 'Archived']].map(([value, label]) => `<option value='${value}'${view.filter === value ? ' selected' : ''}>${label}</option>`).join('')}</select>
                <button type='button' data-action='add'>Add memory</button>
            </div>
            ${shown.length ? `<div class='saga-cards'>${shown.map(card => cardHtml(card)).join('')}</div>` : `<p class='saga-empty'>${empty}</p>`}
        </section>`;
}

function reviewCards(state, disabledKinds = []) {
    return state.cards.filter(card => !card.archived
        && isKindEnabled(card.kind, disabledKinds)
        && (card.review === 'new' || card.stale || (card.audience === 'private' && !card.knowers.length)));
}

function reviewView(state, disabledKinds = []) {
    const cards = reviewCards(state, disabledKinds);
    return `
        <div class='saga-summary-row'><span><strong>${cards.length}</strong> needing attention</span></div>
        <p class='saga-help'>Extraction runs automatically. These are the records that were uncertain, changed after an edit, or need a name before they can be recalled safely.</p>
        ${cards.length ? `<div class='saga-toolbar'><button type='button' data-action='approve-all'>Approve all clean drafts</button></div><div class='saga-cards saga-review-cards'>${cards.map(card => cardHtml(card)).join('')}</div>` : '<p class=\'saga-empty\'>Nothing needs review. The story memory is current.</p>'}`;
}

function recallView(state, view, injection) {
    const percent = injection.budget ? Math.min(100, Math.round((injection.tokens / injection.budget) * 100)) : 0;
    return `
        <div class='saga-recall-head'>
            <div><strong>${injection.tokens}</strong> / ${injection.budget} tokens <span class='saga-muted'>(${percent}%)</span></div>
            <label class='saga-inline-field'>Point of view<select id='saga-pov'><option value='public'${view.pov === 'public' ? ' selected' : ''}>Public only</option><option value='auto'${view.pov === 'auto' ? ' selected' : ''}>Current speaker (auto)</option>${(view.povNames || []).map(name => `<option value='${escapeHtml(name)}'${view.pov === name ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('')}</select></label>
            <button type='button' data-action='refresh-recall'>Refresh</button>
        </div>
        <div class='saga-budget'><span style='width:${percent}%'></span></div>
        <div class='saga-recall-grid'>
            <section>
                <h3>Exactly what is injected</h3>
                <pre class='saga-injection'>${escapeHtml(injection.text || 'Nothing is injected yet. Add memories or scan the chat.')}</pre>
            </section>
            <section>
                <h3>Why these memories</h3>
                ${injection.arcs.length ? `<h4>Chapters</h4>${injection.arcs.map(item => `<div class='saga-reason'><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.reasons)}</span></div>`).join('')}` : '<p class=\'saga-muted\'>No chapters selected.</p>'}
                ${injection.cards.length ? `<h4>Memories</h4>${injection.cards.map(item => `<div class='saga-reason'><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.reasons)} · score ${item.score}</span></div>`).join('')}` : '<p class=\'saga-muted\'>No memories selected.</p>'}
                ${injection.dropped ? `<p class='saga-muted'>${injection.dropped} more candidate${injection.dropped === 1 ? '' : 's'} did not fit the budget.</p>` : ''}
            </section>
        </div>`;
}

function aboutView(state, settings, owner) {
    return `
        <div class='saga-about'>
            <h3>A story memory, not a second chat</h3>
            <p>Saga keeps three layers: the recent chat stays verbatim; chapters compress what came before; memories preserve events, promises, facts, open threads, and private knowledge. Retrieval is deterministic and visible.</p>
            <p>Long-term memories are facts, relationships, preferences, and events. Session memories are scenes, revelations, developments, and details. Importance runs from 1 (fluff) to 3 (core); expiration runs from scene (short-lived) to session (this chat) to permanent (cross-chat).</p>
            <p>Nothing is written into the chat. Memories are injected as context, can be pinned, edited, archived, and promoted to cross-chat memory for ${owner ? escapeHtml(owner.label) : 'the current cast'}.</p>
            <dl>
                <dt>Connection profile</dt><dd>${settings.profileId ? escapeHtml(settings.profileId) : 'Follow the active chat profile'}</dd>
                <dt>Cross-chat memory</dt><dd>${settings.crossChat ? 'Enabled' : 'Disabled'}</dd>
                <dt>Chat records</dt><dd>${state.cards.length} memories, ${state.arcs.length} chapters</dd>
            </dl>
            <div class='saga-card-actions'><button type='button' data-action='open-settings'>Open full settings</button><button type='button' data-action='export'>Export JSON</button><button type='button' data-action='import'>Import JSON</button></div>
        </div>`;
}

export function overlayHtml({ state, view, injection, settings, owner, profileLabel }) {
    const activeTab = view.tab === 'story' ? 'memories' : view.tab;
    const disabledKinds = Array.isArray(settings?.disabledKinds) ? settings.disabledKinds : [];
    const body = activeTab === 'chapters'
        ? chaptersView(state, view)
        : activeTab === 'review'
            ? reviewView(state, disabledKinds)
            : activeTab === 'recall'
                ? recallView(state, view, injection)
                : activeTab === 'about'
                    ? aboutView(state, settings, owner)
                    : memoriesView(state, view, disabledKinds);
    const reviewCount = reviewCards(state, disabledKinds).length;
    return `
        <div class='saga-scrim' data-action='close'></div>
        <div class='saga-panel' role='dialog' aria-modal='true' aria-label='Saga story memory'>
            <header class='saga-head'>
                <div class='saga-brand'><span class='saga-mark'>S</span><div><strong>Saga</strong><small>${owner ? `<span class='saga-brand-prefix'>Story memory · </span>${escapeHtml(owner.label)}` : 'Story memory'}</small></div></div>
                <div class='saga-head-actions'>
                    <button type='button' data-action='scan' title='Process new messages'>${view.busy ? 'Working…' : 'Scan new'}</button>
                    <button type='button' data-action='close' aria-label='Close'>✕</button>
                </div>
            </header>
            <nav class='saga-tabs' aria-label='Saga sections'>
                ${TABS.map(tab => `<button type='button' class='saga-tab${activeTab === tab.id ? ' is-active' : ''}' data-tab='${tab.id}' aria-current='${activeTab === tab.id ? 'page' : 'false'}'>${tab.label}${tab.id === 'review' && reviewCount ? `<span class='saga-count'>${reviewCount}</span>` : ''}</button>`).join('')}
            </nav>
            <div class='saga-body'><div class='saga-views'>${body}</div></div>
            <footer class='saga-foot'>
                <span>${escapeHtml(view.status || (view.busy ? 'Reading the latest messages…' : `Profile: ${profileLabel || 'not selected'}`))}</span>
                <span class='saga-muted'>${settings.enabled ? 'Active' : 'Paused'}</span>
            </footer>
        </div>
        ${view.editing ? editorHtml(state.cards.find(card => card.id === view.editing) || null, { isNew: view.editing === 'new', disabledKinds }) : ''}
        ${view.arcEditing ? arcEditorHtml(state.arcs.find(arc => arc.id === view.arcEditing) || null) : ''}
        ${view.editingKind ? kindManagerHtml(state, disabledKinds) : ''}`;
}

// Deleting a kind drops every record the model ever filed under it, in this
// chat and (when cross-chat is on) in the cross-chat vault.
export function kindManagerHtml(state, disabledKinds = []) {
    const offList = Array.isArray(disabledKinds) ? disabledKinds : [];
    const counts = new Map(CARD_KINDS.map(kind => [kind, 0]));
    for (const card of state?.cards || []) counts.set(card.kind, (counts.get(card.kind) || 0) + 1);
    const rows = CARD_KINDS.map((kind, position) => {
        const on = isKindEnabled(kind, offList);
        const count = counts.get(kind) || 0;
        return `
            <li class='saga-kind-row${on ? '' : ' is-off'}' data-kind='${kind}'>
                <label class='saga-kind-toggle'>
                    <input type='checkbox' name='enabled' data-kind='${kind}'${on ? ' checked' : ''}>
                    <span class='saga-kind-chip-dot' data-kind='${kind}' aria-hidden='true'></span>
                    <span class='saga-kind-name'>${escapeHtml(KIND_LABEL[kind] || kind)}<small>${escapeHtml(kindDescription(kind))}</small></span>
                </label>
                <span class='saga-kind-count${count ? '' : ' is-zero'}'>${count} ${count === 1 ? 'memory' : 'memories'}</span>
                <button id='saga-kind-del-${position}' type='button' class='saga-danger' data-action='kind-delete' data-kind='${kind}' title='${count ? `Delete ${count} ${count === 1 ? 'memory' : 'memories'} of this kind` : 'Nothing to delete'}' aria-label='Delete ${escapeHtml(KIND_LABEL[kind] || kind)} memories'${count ? '' : ' disabled'}>Delete</button>
            </li>`;
    }).join('');
    const off = offList.length;
    return `
        <div class='saga-editor-scrim' data-action='kinds-cancel'></div>
        <div class='saga-editor saga-kind-manager' role='dialog' aria-modal='true' aria-label='Memory kinds'>
            <h3>Memory kinds</h3>
            <p class='saga-help'>Turning a kind off stops Saga from extracting, recalling, or asking you to review it. Nothing is deleted. Delete removes every memory of that kind in this chat, and the kind is turned off so it stays gone.</p>
            <ul class='saga-kind-list'>${rows}</ul>
            <div class='saga-editor-actions'>
                <span class='saga-muted'>${off ? `${off} kind${off === 1 ? '' : 's'} off` : 'All 16 kinds on'}</span>
                <button type='button' data-action='kinds-done'>Done</button>
            </div>
        </div>`;
}

export function arcEditorHtml(arc) {
    if (!arc) return '';
    const sources = (arc.cardIds || []).length;
    return `
        <div class='saga-editor-scrim' data-action='arc-editor-cancel'></div>
        <form class='saga-editor' data-saga-form='arc' data-id='${escapeHtml(arc.id)}'>
            <h3>Edit chapter</h3>
            <p class='saga-muted'>${escapeHtml(formatRange(arc.from, arc.to))} · ${sources} source memor${sources === 1 ? 'y' : 'ies'}</p>
            <label>Title<input name='title' class='text_pole' maxlength='120' value='${escapeHtml(arc.title || '')}' required></label>
            <label>Recap<textarea name='text' class='text_pole' rows='8' maxlength='2400' required>${escapeHtml(arc.text || '')}</textarea></label>
            <div class='saga-editor-actions'>
                <button type='button' class='saga-danger' data-action='arc-delete' data-id='${escapeHtml(arc.id)}'>Delete chapter</button>
                <span class='saga-spacer'></span>
                <button type='button' data-action='arc-editor-cancel'>Cancel</button>
                <button type='submit'>Save chapter</button>
            </div>
        </form>`;
}

export function editorHtml(card, { isNew = false, disabledKinds = [] } = {}) {
    const value = card || {};
    const kinds = CARD_KINDS.filter(kind => isKindEnabled(kind, disabledKinds) || value.kind === kind);
    return `
        <div class='saga-editor-scrim' data-action='editor-cancel'></div>
        <form class='saga-editor' data-saga-form='editor'>
            <h3>${isNew ? 'Add a memory' : 'Edit memory'}</h3>
            <label>Title<input name='title' class='text_pole' maxlength='120' value='${escapeHtml(value.title || '')}' required></label>
            <label>Memory<textarea name='text' class='text_pole' rows='5' maxlength='1600' required>${escapeHtml(value.text || '')}</textarea></label>
            <div class='saga-form-row'>
                <label>Kind<select name='kind'>${kinds.map(kind => `<option value='${kind}'${value.kind === kind ? ' selected' : ''}>${KIND_LABEL[kind] || kind}</option>`).join('')}</select></label>
                <label>Status<select name='status'>${CARD_STATUS.map(status => `<option value='${status}'${value.status === status ? ' selected' : ''}>${status}</option>`).join('')}</select></label>
                <label>Importance<input name='importance' type='number' min='1' max='3' value='${Number(value.importance) || 2}'></label>
                <label>Expiration<select name='expiration'>${EXPIRATIONS.map(expiration => `<option value='${expiration}'${(value.expiration || KIND_EXPIRATION[value.kind] || 'session') === expiration ? ' selected' : ''}>${expiration}</option>`).join('')}</select></label>
            </div>
            <div class='saga-form-row'>
                <label>Audience<select name='audience'><option value='public'${value.audience !== 'private' ? ' selected' : ''}>Public</option><option value='private'${value.audience === 'private' ? ' selected' : ''}>Private</option></select></label>
                <label>Known to (comma names)<input name='knowers' class='text_pole' value='${escapeHtml((value.knowers || []).join(', '))}'></label>
            </div>
            <label>Never reveal to (comma names)<input name='secretsFrom' class='text_pole' value='${escapeHtml((value.secretsFrom || []).join(', '))}'></label>
            <label>Keywords (comma separated)<input name='keywords' class='text_pole' value='${escapeHtml((value.keywords || []).join(', '))}'></label>
            <label class='saga-check'><input name='pinned' type='checkbox'${value.pinned ? ' checked' : ''}> Pin this memory into every relevant context</label>
            ${value.evidence?.length ? `<div class='saga-editor-evidence'><strong>Source</strong>${value.evidence.map(item => `<button type='button' class='saga-evidence' data-action='jump' data-message='${item.message}'>Message ${item.message + 1}</button>`).join(' ')}</div>` : ''}
            <div class='saga-editor-actions'>
                <button type='button' class='saga-danger' data-action='card-delete' data-id='${escapeHtml(value.id || '')}' data-kind='${escapeHtml(value.kind || '')}'${isNew ? ' disabled' : ''}>${value.archived ? 'Delete archived memory' : 'Delete memory'}</button>
                <button type='button' data-action='card-archive' data-id='${escapeHtml(value.id || '')}'${isNew ? ' disabled' : ''}>${value.archived ? 'Unarchive' : 'Archive'}</button>
                <span class='saga-spacer'></span>
                <button type='submit'>${isNew ? 'Add memory' : 'Save changes'}</button>
                <button type='button' data-action='editor-cancel'>Cancel</button>
            </div>
        </form>`;
}
