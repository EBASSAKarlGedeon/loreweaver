import { esc, safeStr, truncate } from '../util.js';
import { displayName, presentEntities } from '../entities.js';
import { trackerDefinitions, visibleTrackers } from '../trackers.js';
import { threadPressure } from '../snapshot.js';
import { effectiveStats } from '../abilities.js';
import { checkOutcome } from '../checks.js';
import { activeFacts, factSummary, ledgerFacts, selectFacts } from '../facts.js';
import { ATLAS_FILTERS, atlasCounts, atlasEntries, worldIndex } from '../atlas.js';
import { continuitySummary } from '../continuity.js';
import { loreSummary } from '../lore.js';
import { abilityList, avatarHtml, barsHtml, chipHtml, empty, icon, pill, quote, resourceEditor, section, statEditor, statGrid } from './components.js';

function trackerAddForm(owner, label = 'Add tracker') {
    return `<details class="wf-details wf-tracker-add"><summary>${icon('plus')} ${esc(label)}</summary>
        <form class="wf-form wf-form--grid" data-wf-form="tracker-add">
            <input type="hidden" name="owner" value="${esc(owner)}">
            <label>Key<input name="key" placeholder="resolve" required></label>
            <label>Label<input name="label" placeholder="Resolve"></label>
            <label>Start<input type="number" name="start" value="100" min="0"></label>
            <label>Max<input type="number" name="max" value="100" min="0"></label>
            <input type="hidden" name="unlimited" value="off">
            <div class="wf-form-wide wf-form-actions"><button class="wf-btn" type="submit">Add tracker</button></div>
        </form>
    </details>`;
}

function statAddForm(owner, label = 'Add stat') {
    return `<details class="wf-details"><summary>${icon('plus')} ${esc(label)}</summary>
        <form class="wf-form wf-form-row" data-wf-form="stat-add">
            <input type="hidden" name="owner" value="${esc(owner)}">
            <input name="key" placeholder="stat key" required>
            <input type="number" name="value" value="10">
            <button class="wf-btn" type="submit">Add stat</button>
        </form>
    </details>`;
}

function minus(value) {
    const number = Number(value) || 0;
    return number < 0 ? `−${Math.abs(number)}` : `+${number}`;
}

function checkCard(check) {
    if (!check) return '';
    const tone = check.critical || check.success ? 'up' : 'down';
    const parts = [`d${check.die} ${check.roll}`, `${minus(check.modifier)} stat`];
    if (check.bonus) parts.push(`${minus(check.bonus)} ability`);
    if (check.spendBonus) parts.push(`${minus(check.spendBonus)} effort`);
    return `<div class="wf-check-card wf-check-card--${tone}">
        <div class="wf-check-main"><span class="wf-check-die">${esc(check.roll)}</span><div><b>${esc((check.stat || 'check').toUpperCase())} CHECK</b><small>${esc(check.total)} vs DC ${esc(check.dc)} · ${esc(checkOutcome(check))}</small></div></div>
        <div class="wf-check-meta">${esc(parts.join(' · '))}${check.spendKey ? ` · spent ${esc(check.spendKey)} ${esc(check.spendAmount)}` : ''}</div>
    </div>`;
}

function checkForm(state, view = {}) {
    const settings = view.settings || {};
    const stats = Object.entries(effectiveStats(state.hero));
    if (!stats.length) return '<p class="wf-muted wf-small">Add a stat to the hero sheet before using the referee.</p>';
    const trackers = visibleTrackers(state, state.hero, { includeHidden: true }).filter(item => !item.def.unlimited && item.def.role !== 'life');
    const spends = trackers.map(item => `<option value="${esc(item.key)}">${esc(item.resource.label || item.key)} (${esc(item.resource.cur)})</option>`).join('');
    const statOptions = stats.map(([key, value]) => `<option value="${esc(key)}">${esc(key)} ${esc(value)}</option>`).join('');
    const pending = state.pendingCheck ? `<div class="wf-pending-check"><span>${icon('hourglass-half')} Waiting for the next reply</span><button class="wf-btn wf-btn--small wf-btn--ghost" type="button" data-wf-action="cancel-check">Cancel</button></div>` : '';
    return `${pending}
    <form class="wf-form wf-form--grid" data-wf-form="check">
        <label>Stat<select name="stat">${statOptions}</select></label>
        <label>DC<input type="number" name="dc" value="${esc(settings.checkDc ?? 12)}" min="0"></label>
        <label>Die<select name="die"><option value="20" ${(settings.checkDie ?? 20) === 20 ? 'selected' : ''}>d20</option><option value="100" ${settings.checkDie === 100 ? 'selected' : ''}>d100</option></select></label>
        <label>Modifier<select name="mode"><option value="dnd" ${(settings.checkMod || 'dnd') === 'dnd' ? 'selected' : ''}>d20 modifier</option><option value="raw" ${settings.checkMod === 'raw' ? 'selected' : ''}>raw stat</option></select></label>
        <label>Effort tracker<select name="spendKey"><option value="">none</option>${spends}</select></label>
        <label>Effort amount<input type="number" name="spendAmount" value="0" min="0"></label>
        <div class="wf-form-wide wf-form-actions"><button class="wf-btn wf-btn--primary" type="submit">${icon('dice-d20')} Roll check</button></div>
    </form>
    <p class="wf-muted wf-small">The roll is yours, not the model's. The result enters the next reply before it is written; the prose never names the die or the number.</p>`;
}

function heroPanel(state, view = {}) {
    const hero = state.hero;
    const trackers = trackerDefinitions(state);
    const aliases = (hero.aliases || []).map(a => pill(a)).join('');
    const titles = (hero.titles || []).map(t => pill(t, 'title')).join('');
    const abilities = abilityList(hero, 'hero');
    const lastCheck = state.pendingCheck || state.lastCheck;
    const conditions = (hero.conditions || []).length
        ? `<div class="wf-pills">${hero.conditions.map(c => pill(c, 'warn')).join('')}</div>`
        : '<p class="wf-muted">No conditions.</p>';
    const xp = `<div class="wf-kv"><span>Experience</span><b>${esc(hero.xp ?? 0)} / ${esc(hero.xpMax ?? 300)}</b></div>`;
    return `
        <div class="wf-hero-card">
            ${avatarHtml(hero, { size: 'lg' })}
            <div class="wf-hero-card-id">
                <h2>${esc(displayName(hero))}</h2>
                <div class="wf-pills">${pill(hero.tier || 'Unranked', 'accent')}${hero.level ? pill(`Level ${hero.level}`) : ''}${hero.form ? pill(hero.form) : ''}</div>
                <p class="wf-muted">${esc(hero.designation || '')}</p>
            </div>
        </div>
        ${aliases || titles ? `<div class="wf-aka">${aliases}${titles}</div>` : ''}
        ${barsHtml(hero, state)}
        ${xp}
        ${lastCheck ? checkCard(lastCheck) : ''}
        ${section('Referee', checkForm(state, view))}
        ${section('Stats', statGrid(hero) || '<p class="wf-muted">No numeric stats in this world.</p>', { action: '<button class="wf-btn wf-btn--small" data-wf-action="level-up">Level up</button>' })}
        ${section('Abilities', abilities)}
        ${section('Conditions', conditions)}
        ${section('Notes', hero.notes ? `<p class="wf-prose">${esc(hero.notes)}</p>` : '<p class="wf-muted">No notes.</p>')}
        <details class="wf-details wf-edit">
            <summary>${icon('pen-to-square')} Edit sheet</summary>
            <form class="wf-form wf-form--grid" data-wf-form="hero">
                <label>Name<input name="name" value="${esc(hero.name)}" placeholder="${esc(hero.designation)}"></label>
                <label>Designation<input name="designation" value="${esc(hero.designation)}"></label>
                <label>Tier<select name="tier">${['Intrinsic', 'Common', 'Extra', 'Unique', 'Ultimate'].map(t => `<option value="${esc(t)}" ${hero.tier === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
                <label>Form<input name="form" value="${esc(hero.form)}"></label>
                <label>Level<input type="number" name="level" value="${esc(hero.level || 1)}" min="1"></label>
                <label>XP<input type="number" name="xp" value="${esc(hero.xp ?? 0)}" min="0"></label>
                <label>XP to next<input type="number" name="xpMax" value="${esc(hero.xpMax ?? 300)}" min="1"></label>
                <div class="wf-form-wide"><h4 class="wf-subhead">Trackers</h4>${resourceEditor(hero, { trackers })}</div>
                <div class="wf-form-wide"><h4 class="wf-subhead">Stats</h4>${statEditor(hero)}</div>
                <label class="wf-form-wide">Conditions <small>(comma separated)</small><input name="conditions" value="${esc((hero.conditions || []).join(', '))}"></label>
                <label>Aliases <small>(comma separated)</small><input name="aliases" value="${esc((hero.aliases || []).join(', '))}"></label>
                <label>Titles <small>(comma separated)</small><input name="titles" value="${esc((hero.titles || []).join(', '))}"></label>
                <label class="wf-form-wide">Notes<textarea name="notes" rows="4">${esc(hero.notes)}</textarea></label>
                <div class="wf-form-wide wf-form-actions"><button class="wf-btn wf-btn--primary" type="submit">Save sheet</button></div>
            </form>
            ${trackerAddForm('hero')}
            ${statAddForm('hero')}
        </details>`;
}

function lorePanel(state, view) {
    const summary = loreSummary(state);
    const entries = state.lore?.entries || [];
    const rows = entries.map(entry => `<article class="wf-card wf-lore-card">
        <div class="wf-card-head"><b>${esc(entry.title)}</b>${entry.source ? pill(entry.source, 'accent') : ''}${entry.constant ? pill('always') : ''}</div>
        <p class="wf-prose">${esc(truncate(entry.text, 700))}</p>
        ${(entry.keys || []).length ? `<div class="wf-pills">${entry.keys.slice(0, 6).map(key => pill(key)).join('')}</div>` : ''}
    </article>`).join('');
    return section(`Lore in play${summary.count ? ` (${summary.count})` : ''}`, `
        <div class="wf-form-row"><button class="wf-btn wf-btn--small" data-wf-action="refresh-lore" ${view.loreBusy ? 'disabled' : ''}>${view.loreBusy ? 'Reading World Info…' : 'Refresh from World Info'}</button></div>
        <p class="wf-muted wf-small">Wayfarer reads the active World Info before each director pass. Always-on entries are kept; keyword entries match the last few messages, the scene and the player's action. Recaps stay capped so they cannot crowd out the scene.</p>
        ${rows || empty('No lore activated yet.', 'A keyword entry activates when the recent prose names it; an always-on entry activates every turn.')}
        ${summary.at ? `<p class="wf-muted wf-small">Last read at turn ${esc(summary.seq)}${summary.sources.length ? ` · ${esc(summary.sources.join(', '))}` : ''}.</p>` : ''}
    `);
}

function mapPanel(state, view) {
    const pins = state.map?.pins || [];
    const pinHtml = pins.map(pin => `
        <button class="wf-pin" style="left:${esc(pin.x)}%;top:${esc(pin.y)}%" data-wf-action="open" data-wf-tab="map" title="${esc(pin.name)}">
            <span class="wf-pin-dot"></span>
            <span class="wf-pin-label">${esc(pin.name)}</span>
        </button>`).join('');
    const list = pins.length
        ? `<div class="wf-pin-list">${pins.map(pin => `<details class="wf-pin-entry"><summary><b>${esc(pin.name)}</b><small>${esc([pin.region, pin.status].filter(Boolean).join(' · '))}</small></summary>${pin.notes ? `<p>${esc(pin.notes)}</p>` : ''}</details>`).join('')}</div>`
        : empty('No places pinned yet.', 'The director pins a place when the story reaches it.');
    return `
        <div class="wf-map" aria-label="Campaign map">
            <div class="wf-map-grid"></div>
            ${pinHtml}
            ${pins.length ? '' : '<div class="wf-map-empty">The map is still dark.</div>'}
        </div>
        ${section(`Places ${pins.length ? `(${pins.length})` : ''}`, list)}
        ${lorePanel(state, view)}
        <form class="wf-form wf-form--grid" data-wf-form="pin">
            <label>Place<input name="name" placeholder="The Ashen Gate" required></label>
            <label>Region<input name="region" placeholder="North reach"></label>
            <label>X <input type="number" name="x" value="50" min="0" max="100"></label>
            <label>Y <input type="number" name="y" value="50" min="0" max="100"></label>
            <label class="wf-form-wide">Notes<input name="notes" placeholder="What is here?"></label>
            <div class="wf-form-wide wf-form-actions"><button class="wf-btn" type="submit">Pin place</button></div>
        </form>`;
}

function threadsPanel(state) {
    const pressure = threadPressure(state);
    const open = (state.threads || []).filter(t => t.status === 'open');
    const closed = (state.threads || []).filter(t => t.status !== 'open').slice(-6).reverse();
    const ageOf = thread => pressure.entries.find(entry => entry.thread.id === thread.id)?.age ?? Math.max(0, (state.seq || 0) - (thread.openedSeq || 0));
    const card = (thread, isOpen) => {
        const age = ageOf(thread);
        const overdue = isOpen && (pressure.entries.find(entry => entry.thread.id === thread.id)?.overdue ?? false);
        return `<article class="wf-card wf-thread ${isOpen ? '' : 'is-closed'}">
            <div class="wf-card-head"><b>${esc(thread.title)}</b><span class="wf-pills">${pill(thread.kind || 'thread', isOpen ? 'accent' : '')}${overdue ? pill('OVERDUE', 'warn') : ''}</span></div>
            <div class="wf-meta-line">${isOpen ? `${esc(age)} turns old` : 'resolved'}</div>
            ${quote(thread.evidence)}
            ${isOpen ? `<button class="wf-btn wf-btn--small" data-wf-action="resolve-thread" data-id="${esc(thread.id)}">Resolve</button>` : ''}
        </article>`;
    };
    const openBody = open.length ? open.map(t => card(t, true)).join('') : empty('No open threads.', 'Threads are the promises the story has not kept yet.');
    const closedBody = closed.length ? closed.map(t => card(t, false)).join('') : '<p class="wf-muted">Nothing resolved yet.</p>';
    return `
        ${section(`Open (${open.length})`, openBody)}
        <form class="wf-form" data-wf-form="thread">
            <input name="title" placeholder="Open a thread…" required>
            <select name="kind"><option value="quest">quest</option><option value="threat">threat</option><option value="mystery">mystery</option><option value="bond">bond</option><option value="debt">debt</option></select>
            <button class="wf-btn" type="submit">Open</button>
        </form>
        ${section('Resolved', closedBody, { className: 'wf-section--muted' })}`;
}

function chroniclePanel(state, view) {
    const chronicle = state.chronicle || {};
    const scenes = (chronicle.scenes || []).slice().reverse();
    const chapters = (chronicle.chapters || []).slice().reverse();
    const chapterCards = chapters.slice(0, 3).map(chapter => `<article class="wf-card wf-chapter">
        <div class="wf-card-head"><b>${esc(chapter.title)}</b>${pill('chapter')}</div>
        <div class="wf-meta-line">turns ${esc(chapter.fromSeq)}–${esc(chapter.toSeq)} · ${esc((chapter.sceneIds || []).length)} scenes</div>
        <p class="wf-prose">${esc(chapter.summary)}</p>
    </article>`).join('');
    const sceneCards = scenes.slice(0, 6).map(scene => {
        const people = (scene.participants || []).map(person => person.name).filter(Boolean).join(', ');
        return `<article class="wf-card wf-scene">
            <div class="wf-card-head"><b>${esc(scene.title)}</b><span class="wf-meta-line">turn ${esc(scene.closedSeq)}</span></div>
            <div class="wf-meta-line">${[scene.location, people].filter(Boolean).map(esc).join(' · ') || 'unmapped'}</div>
            <p class="wf-prose">${esc(scene.summary)}</p>
        </article>`;
    }).join('');
    const status = chronicle.dirty
        ? `<p class="wf-error">The last scene could not be written${chronicle.lastError ? `: ${esc(truncate(chronicle.lastError, 220))}` : '.'} It will retry on the next turn.</p>`
        : '';
    const body = scenes.length
        ? `${chapterCards}${sceneCards}${scenes.length > 6 ? `<p class="wf-muted wf-small">Showing the latest 6 of ${esc(scenes.length)} scenes.</p>` : ''}`
        : empty('No chronicle yet.', 'Every few turns the chronicler turns the transcript into a scene card.');
    return section(`Story so far${scenes.length ? ` (${scenes.length})` : ''}`, `
        <div class="wf-form-row wf-chronicle-actions">
            <button class="wf-btn wf-btn--small" data-wf-action="chronicle-now" ${view.busy ? 'disabled' : ''}>Chronicle now</button>
            <span class="wf-muted wf-small">${chronicle.lastAt ? 'last pass ' + esc(new Date(chronicle.lastAt).toLocaleString()) : 'derived from turns; rewinds with state'}</span>
        </div>
        ${status}
        ${body}
    `);
}

function factTypeOptions(selected = 'fact') {
    return ['fact', 'world', 'character', 'relationship', 'place', 'item', 'faction', 'event', 'secret'].map(type =>
        `<option value="${type}" ${selected === type ? 'selected' : ''}>${type[0].toUpperCase() + type.slice(1)}</option>`).join('');
}

function continuityPanel(state, view) {
    const summary = continuitySummary(state);
    const findings = state.continuity?.findings || [];
    const cards = findings.map(finding => `<article class="wf-card wf-continuity-card">
        <div class="wf-card-head"><b>${esc(truncate(finding.summary, 240))}</b>${pill(finding.kind, 'accent')}${pill(finding.severity, finding.severity === 'high' ? 'danger' : finding.severity === 'medium' ? 'warn' : '')}</div>
        ${finding.evidence ? quote(finding.evidence) : '<p class="wf-error wf-small">No quote attached.</p>'}
        ${finding.suggestion ? `<p class="wf-muted wf-small">${esc(finding.suggestion)}</p>` : ''}
        <div class="wf-meta-line">${finding.verified ? 'quote found in transcript' : 'quote unverified'}</div>
    </article>`).join('');
    const body = `<details class="wf-details wf-continuity" ${findings.length ? 'open' : ''}>
        <summary>${icon('link')} Continuity findings${summary.total ? ` (${esc(summary.total)})` : ''}</summary>
        <div class="wf-form-row"><button class="wf-btn wf-btn--small" data-wf-action="continuity-review" ${view.continuityBusy ? 'disabled' : ''}>${view.continuityBusy ? 'Reviewing…' : 'Review continuity'}</button></div>
        ${state.continuity?.error ? `<p class="wf-error">${esc(state.continuity.error)}</p>` : ''}
        ${cards || (summary.reviewedSeq ? '<p class="wf-muted wf-small">No contradictions or dropped threads were found.</p>' : '<p class="wf-muted wf-small">No review yet. The reviewer reads recent prose against the sheet, chronicle and facts; it never edits them.</p>')}
        ${summary.unverified ? `<p class="wf-muted wf-small">${esc(summary.unverified)} finding${summary.unverified === 1 ? '' : 's'} could not be matched to an exact quote.</p>` : ''}
        <p class="wf-muted wf-small">${summary.reviewedSeq ? `Last reviewed at turn ${esc(summary.reviewedSeq)}.` : ''} This is a warning list, not a rewrite.</p>
    </details>`;
    return section('Continuity', body, { action: summary.high ? pill(`${summary.high} high`, 'danger') : '' });
}

function atlasPanel(state, view) {
    const filter = view.atlasFilter || 'all';
    const reveal = view.atlasReveal === true;
    const counts = atlasCounts(state);
    const secrets = activeFacts(state).filter(fact => fact.type === 'secret').length;
    const entries = atlasEntries(state, { filter, reveal, snapshots: view.snapshots || [], limit: 24 });
    const filters = ATLAS_FILTERS.map(([key, label]) =>
        `<button class="wf-seg ${filter === key ? 'is-active' : ''}" data-wf-action="atlas-filter" data-filter="${key}">${esc(label)}</button>`).join('');
    const rows = entries.length ? entries.map(entry => `<div class="wf-atlas-row wf-atlas-row--${esc(entry.kind)}">
        <div class="wf-atlas-mark">${esc(entry.seq)}</div>
        <div class="wf-atlas-body"><div class="wf-atlas-title">${esc(truncate(entry.title, 80))}${entry.retired ? pill('retired') : ''}</div>
        <p>${esc(truncate(entry.summary, 190))}</p><small>${[entry.meta, entry.kind].filter(Boolean).map(esc).join(' · ')}</small></div>
        ${entry.index >= 0 ? `<button class="wf-btn wf-btn--small wf-btn--ghost" data-wf-action="jump-source" data-index="${esc(entry.index)}">${icon('arrow-up-right-from-square')}</button>` : ''}
    </div>`).join('') : empty('Nothing under this lens yet.', 'Scenes, durable facts, witnessed memories and threads gather here.');
    const index = worldIndex(state, { reveal });
    const entityCards = index.entities.slice(0, 12).map(entity => `<button class="wf-atlas-entity" data-wf-action="open-cast" data-name="${esc(entity.name)}">
        <b>${esc(entity.name)}</b><small>${esc([entity.tier, entity.status, `${entity.count} fact${entity.count === 1 ? '' : 's'}`, entity.secretsKnown ? `${entity.secretsKnown} secret${entity.secretsKnown === 1 ? '' : 's'} known` : ''].filter(Boolean).join(' · '))}</small>
    </button>`).join('');
    const placeCards = index.places.slice(0, 12).map(place => `<div class="wf-atlas-place"><b>${esc(place.name)}</b><small>${esc(place.count)} fact${place.count === 1 ? '' : 's'}</small></div>`).join('');
    return section('Memory Atlas', `
        <div class="wf-atlas-counts"><span><b>${esc(counts.scenes)}</b> scenes</span><span><b>${esc(counts.facts)}</b> facts</span><span><b>${esc(counts.memories)}</b> witnessed</span><span><b>${esc(counts.threads)}</b> threads</span></div>
        <div class="wf-segmented">${filters}</div>
        <div class="wf-atlas">${rows}</div>
        <details class="wf-details wf-atlas-world"><summary>${icon('globe')} World index</summary>
            <div class="wf-atlas-entities">${entityCards || '<p class="wf-muted wf-small">No named cast yet.</p>'}</div>
            ${placeCards ? `<div class="wf-atlas-places">${placeCards}</div>` : ''}
        </details>
    `, { action: secrets && !reveal ? `<button class="wf-btn wf-btn--small wf-btn--ghost" data-wf-action="atlas-reveal">Reveal ${esc(secrets)} secret${secrets === 1 ? '' : 's'}</button>` : '' });
}

function factsPanel(state, view) {
    const counts = factSummary(state);
    const reveal = view.atlasReveal === true;
    const allActive = selectFacts(state, 24);
    const hiddenSecrets = reveal ? 0 : allActive.filter(fact => fact.type === 'secret').length;
    const active = allActive.filter(fact => reveal || fact.type !== 'secret').slice(0, 12);
    const activeIds = new Set(activeFacts(state).map(fact => fact.id));
    const retired = ledgerFacts(state).filter(fact => !activeIds.has(fact.id) && (reveal || fact.type !== 'secret')).slice(-6).reverse();
    const gate = hiddenSecrets ? `<article class="wf-card wf-secret-gate">
        <div class="wf-card-head"><b>${esc(hiddenSecrets)} secret${hiddenSecrets === 1 ? '' : 's'} kept behind the veil</b>${pill('spoilers', 'title')}</div>
        <p class="wf-muted wf-small">The director knows these. Reveal them only when you want the whole board.</p>
        <button class="wf-btn wf-btn--small wf-btn--ghost" data-wf-action="atlas-reveal">Reveal secrets</button>
    </article>` : '';
    const cards = active.map(fact => {
        const subjects = (fact.subjects || []).map(subject => subject.name).filter(Boolean).join(', ');
        const known = (fact.knownBy || []).map(subject => subject.name).filter(Boolean).join(', ') || 'no one yet';
        const snapshotIndex = (view.snapshots || []).find(entry => Number(entry.seq) === Number(fact.validFrom))?.index;
        const sourceIndex = Number(fact.source?.messageIndex) >= 0 ? Number(fact.source.messageIndex) : (Number.isFinite(Number(snapshotIndex)) ? Number(snapshotIndex) : -1);
        return `<article class="wf-card wf-fact${fact.pinned ? ' is-pinned' : ''}">
            <div class="wf-card-head"><b>${esc(truncate(fact.text, 240))}</b>${pill(fact.type, 'accent')}${fact.pinned ? pill('pinned', 'title') : ''}</div>
            <div class="wf-meta-line">${[`importance ${fact.importance}`, fact.durability, subjects, fact.type === 'secret' ? `known by ${known}` : '', `turn ${fact.validFrom}`].filter(Boolean).map(esc).join(' · ')}</div>
            <div class="wf-form-row">
                <button class="wf-btn wf-btn--small wf-btn--ghost" data-wf-action="pin-fact" data-id="${esc(fact.id)}">${fact.pinned ? 'Unpin' : 'Pin'}</button>
                <button class="wf-btn wf-btn--small wf-btn--ghost" data-wf-action="retire-fact" data-id="${esc(fact.id)}">Retire</button>
                ${sourceIndex >= 0 ? `<button class="wf-btn wf-btn--small wf-btn--ghost" data-wf-action="jump-source" data-index="${esc(sourceIndex)}">${icon('arrow-up-right-from-square')}</button>` : ''}
            </div>
            <details class="wf-details wf-fact-edit"><summary>${icon('pen')} Edit this fact</summary>
                <form class="wf-form wf-form--grid" data-wf-form="fact-edit">
                    <input type="hidden" name="id" value="${esc(fact.id)}">
                    <label>Type<select name="type">${factTypeOptions(fact.type)}</select></label>
                    <label>Importance<input type="number" name="importance" value="${esc(fact.importance)}" min="1" max="5"></label>
                    <label>Durability<select name="durability"><option value="long" ${fact.durability === 'long' ? 'selected' : ''}>Long</option><option value="permanent" ${fact.durability === 'permanent' ? 'selected' : ''}>Permanent</option><option value="scene" ${fact.durability === 'scene' ? 'selected' : ''}>This scene</option></select></label>
                    <label>Subjects<input name="subjects" value="${esc(subjects)}"></label>
                    <label class="wf-form-wide">Fact<textarea name="text" rows="2" maxlength="500" required>${esc(fact.text)}</textarea></label>
                    <label class="wf-form-wide">Triggers<input name="triggers" value="${esc((fact.triggers || []).join(', '))}"></label>
                    <label class="wf-form-wide">Known by<input name="knownBy" value="${esc((fact.knownBy || []).map(subject => subject.name).join(', '))}" placeholder="Only for secrets"></label>
                    <div class="wf-form-wide wf-form-actions"><button class="wf-btn" type="submit">Save fact</button></div>
                </form>
            </details>
        </article>`;
    }).join('');
    const retiredCards = retired.length ? `<details class="wf-details"><summary>${icon('clock-rotate-left')} Retired facts (${esc(counts.retired)})</summary>${retired.map(fact => `<article class="wf-card wf-fact is-retired">
        <div class="wf-card-head"><b>${esc(truncate(fact.text, 180))}</b>${pill(fact.type || 'fact')}</div>
        <div class="wf-meta-line">${esc(fact.retiredReason || 'retired')} · turn ${esc(fact.validFrom)}–${esc(fact.validTo ?? '?')}</div>
    </article>`).join('')}</details>` : '';
    return section(`Durable facts (${counts.active})`, `
        ${gate}
        ${cards || (hiddenSecrets ? '' : empty('No durable facts yet.', 'A promise, a secret, a place rule, or a bond that later scenes must honor belongs here.'))}
        ${retiredCards}
        <details class="wf-details wf-fact-add"><summary>${icon('plus')} Add a durable fact</summary>
            <form class="wf-form wf-form--grid" data-wf-form="fact">
                <label>Type<select name="type">${factTypeOptions('fact')}</select></label>
                <label>Importance<input type="number" name="importance" value="3" min="1" max="5"></label>
                <label>Durability<select name="durability"><option value="long">Long</option><option value="permanent">Permanent</option><option value="scene">This scene</option></select></label>
                <label>Subjects<input name="subjects" placeholder="Ashrith, Corvin"></label>
                <label class="wf-form-wide">Fact<textarea name="text" rows="2" maxlength="500" placeholder="What must a later scene still honor?" required></textarea></label>
                <label class="wf-form-wide">Triggers<input name="triggers" placeholder="bell, shrine, oath (optional)"></label>
                <label class="wf-form-wide">Known by<input name="knownBy" placeholder="Only for secrets, e.g. Corvin"></label>
                <div class="wf-form-wide wf-form-actions"><button class="wf-btn" type="submit">Record fact</button></div>
            </form>
        </details>
    `);
}

function memoryPanel(state, view) {
    const filter = view.memoryFilter || 'all';
    let memories = (state.memory || []).slice().reverse();
    if (filter === 'ledger') memories = memories.filter(m => !m.manual);
    if (filter === 'notes') memories = memories.filter(m => m.manual);
    if (filter === 'archived') memories = memories.filter(m => m.archived);
    else memories = memories.filter(m => !m.archived);
    const filters = [['all', 'All'], ['ledger', 'Ledger'], ['notes', 'Notes'], ['archived', 'Archived']].map(([key, label]) =>
        `<button class="wf-seg ${filter === key ? 'is-active' : ''}" data-wf-action="memory-filter" data-filter="${key}">${esc(label)}</button>`).join('');
    const body = memories.length ? memories.map(m => {
        const witnesses = (m.witnesses || []).map(w => {
            const entity = w === state.hero.id ? state.hero : state.cast[w];
            return entity ? displayName(entity) : w;
        }).filter(Boolean).join(', ');
        const owner = m.ownerId ? (m.ownerId === state.hero.id ? state.hero : state.cast[m.ownerId]) : null;
        return `<article class="wf-card wf-memory${m.pinned ? ' is-pinned' : ''}">
            <div class="wf-card-head"><b>${esc(truncate(m.text, 220))}</b>${pill(m.kind || 'fact', m.manual ? 'title' : 'accent')}</div>
            <div class="wf-meta-line">${[m.pinned ? 'pinned' : '', `importance ${m.importance || 2}`, m.manual ? 'manual note' : (m.source === 'adoption' ? 'adoption' : `turn ${esc(m.seq)}`), owner ? `belongs to ${esc(displayName(owner))}` : '', witnesses ? `witness: ${esc(witnesses)}` : ''].filter(Boolean).join(' · ')}</div>
            ${quote(m.quote)}
            <div class="wf-form-row">
                <button class="wf-btn wf-btn--small wf-btn--ghost" data-wf-action="pin-memory" data-id="${esc(m.id)}">${m.pinned ? 'Unpin' : 'Pin'}</button>
                <button class="wf-btn wf-btn--small wf-btn--ghost" data-wf-action="archive-memory" data-id="${esc(m.id)}">${m.archived ? 'Unarchive' : 'Archive'}</button>
                <button class="wf-btn wf-btn--small wf-btn--ghost" data-wf-action="delete-memory" data-id="${esc(m.id)}">Delete</button>
            </div>
            <details class="wf-details"><summary>${icon('pen')} Edit note</summary>
                <form class="wf-form wf-form--grid" data-wf-form="memory-edit">
                    <input type="hidden" name="id" value="${esc(m.id)}">
                    <label>Kind<input name="kind" value="${esc(m.kind || 'fact')}"></label>
                    <label>Importance<input type="number" name="importance" value="${esc(m.importance || 2)}" min="1" max="3"></label>
                    <label class="wf-form-wide">Note<textarea name="text" rows="2" maxlength="800" required>${esc(m.text)}</textarea></label>
                    <label class="wf-form-wide">Triggers<input name="triggers" value="${esc((m.triggers || []).join(', '))}"></label>
                    <div class="wf-form-wide wf-form-actions"><button class="wf-btn" type="submit">Save note</button></div>
                </form>
            </details>
        </article>`;
    }).join('') : empty('Nothing witnessed yet.', 'Memory records what a character actually saw, not everything that happened.');
    return `
        ${atlasPanel(state, view)}
        ${chroniclePanel(state, view)}
        ${factsPanel(state, view)}
        ${continuityPanel(state, view)}
        <div class="wf-segmented">${filters}</div>
        ${body}
        <form class="wf-form" data-wf-form="memory">
            <textarea name="text" rows="2" placeholder="Record something the hero witnessed…" required></textarea>
            <div class="wf-form-row"><input name="witnesses" placeholder="Witnesses (comma separated)"><input name="owner" placeholder="Belongs to (optional)"><button class="wf-btn" type="submit">Record</button></div>
        </form>`;
}

function castPanel(state, view) {
    const query = safeStr(view.castQuery, 80).toLowerCase();
    const trackers = trackerDefinitions(state);
    const all = Object.values(state.cast || {});
    const shown = all.filter(e => !query || [e.name, e.designation, ...(e.aliases || [])].join(' ').toLowerCase().includes(query));
    const present = shown.filter(e => (state.present || []).includes(e.id));
    const absent = shown.filter(e => !(state.present || []).includes(e.id));
    const card = entity => `<details class="wf-card wf-cast">
        <summary>
            ${avatarHtml(entity, { size: 'sm' })}
            <span class="wf-cast-id"><b${entity.color ? ` style="color: ${esc(entity.color)}"` : ''}>${esc(displayName(entity))}</b><small>${esc([entity.designation, entity.level > 1 ? `Lv ${entity.level}` : '', entity.tier, entity.status].filter(Boolean).join(' · '))}</small></span>
            ${(entity.aliases || []).length ? pill(`aka ${entity.aliases[0]}`) : ''}
        </summary>
        <div class="wf-cast-body">
            ${(entity.titles || []).length ? `<div class="wf-pills">${entity.titles.map(t => pill(t, 'title')).join('')}</div>` : ''}
            ${barsHtml(entity, state)}
            ${statGrid(entity)}
            ${(entity.conditions || []).length ? `<div class="wf-pills">${entity.conditions.map(c => pill(c, 'warn')).join('')}</div>` : ''}
            ${abilityList(entity, entity.id)}
            ${entity.bio ? `<p class="wf-prose">${esc(entity.bio)}</p>` : ''}
            ${entity.goal ? `<div class="wf-kv"><span>Goal</span><b>${esc(entity.goal)}</b></div>` : ''}
            ${(entity.beats || []).length ? `<details class="wf-details"><summary>${icon('clock')} Off-screen (${(entity.beats || []).length})</summary>${(entity.beats || []).slice(-4).reverse().map(beat => `<div class="wf-meta-line">${esc([beat.day ? `day ${beat.day}` : '', beat.time, beat.location].filter(Boolean).join(' · '))}</div>${quote(beat.text)}`).join('')}</details>` : ''}
            ${(() => { const owned = (state.memory || []).filter(memory => memory.ownerId === entity.id).slice(-3); return owned.length ? `<details class="wf-details"><summary>Memory (${owned.length})</summary>${owned.map(memory => `<div class="wf-meta-line">${esc(memory.kind)}</div>${quote(memory.text)}`).join('')}</details>` : ''; })()}
            ${entity.notes ? `<p class="wf-prose">${esc(entity.notes)}</p>` : '<p class="wf-muted">No notes.</p>'}
            <div class="wf-form-row">
                <button class="wf-btn wf-btn--small" data-wf-action="cast-enter" data-id="${esc(entity.id)}">${(state.present || []).includes(entity.id) ? 'Leave scene' : 'Enter scene'}</button>
            </div>
            <details class="wf-details wf-edit"><summary>${icon('pen-to-square')} Edit character</summary>
                <form class="wf-form wf-form--grid" data-wf-form="cast-sheet">
                    <input type="hidden" name="id" value="${esc(entity.id)}">
                    <label>Designation<input name="designation" value="${esc(entity.designation)}"></label>
                    <label>Name<input name="name" value="${esc(entity.name)}"></label>
                    <label>Tier<input name="tier" value="${esc(entity.tier)}"></label>
                    <label>Level<input type="number" name="level" value="${esc(entity.level || 1)}" min="1"></label>
                    <label>Status<input name="status" value="${esc(entity.status)}"></label>
                    <label>Avatar<input name="avatar" value="${esc(entity.avatar)}" placeholder="portrait filename or URL"></label>
                    <div class="wf-form-wide"><h4 class="wf-subhead">Trackers</h4>${resourceEditor(entity, { trackers, owner: entity.id })}</div>
                    <div class="wf-form-wide"><h4 class="wf-subhead">Stats</h4>${statEditor(entity, { owner: entity.id })}</div>
                    <label class="wf-form-wide">Conditions <small>(comma separated)</small><input name="conditions" value="${esc((entity.conditions || []).join(', '))}"></label>
                    <label class="wf-form-wide">Bio<textarea name="bio" rows="2">${esc(entity.bio)}</textarea></label>
                    <label>Goal<input name="goal" value="${esc(entity.goal)}"></label>
                    <label>Dialogue color<input type="color" name="color" value="${esc(entity.color || '#c9a227')}"></label>
                    <label class="wf-form-wide">Notes<textarea name="notes" rows="3">${esc(entity.notes)}</textarea></label>
                    <div class="wf-form-wide wf-form-actions"><button class="wf-btn wf-btn--primary" type="submit">Save character</button></div>
                </form>
                ${trackerAddForm(entity.id, 'Add character tracker')}
                ${statAddForm(entity.id, 'Add character stat')}
            </details>
        </div>
    </details>`;
    const proposals = (state.proposals || []).filter(p => p.status === 'pending');
    const proposalHtml = proposals.length ? section('Waiting for you', proposals.map(p => `<article class="wf-card wf-proposal">
        <div class="wf-card-head"><b>${p.type === 'merge' ? 'Merge identities' : 'Proposed name'}</b>${pill('proposal', 'warn')}</div>
        <p>${p.type === 'merge' ? `Merge <b>${esc(displayName(state.cast[p.entityId] || state.hero))}</b> into <b>${esc(displayName(state.cast[p.targetId] || state.hero))}</b>?` : `Grant the name <b>${esc(p.name)}</b> to <b>${esc(displayName(state.cast[p.entityId] || state.hero))}</b>?`}</p>
        ${quote(p.evidence)}
        <div class="wf-form-row"><button class="wf-btn wf-btn--small wf-btn--primary" data-wf-action="confirm-proposal" data-id="${esc(p.id)}">Confirm</button><button class="wf-btn wf-btn--small" data-wf-action="dismiss-proposal" data-id="${esc(p.id)}">Dismiss</button></div>
    </article>`).join('')) : '';
    return `
        ${proposalHtml}
        <form class="wf-form" data-wf-form="cast-search"><input name="query" value="${esc(view.castQuery || '')}" placeholder="Search the cast…"><button class="wf-btn" type="submit">Search</button></form>
        ${section(`Present (${present.length})`, present.length ? present.map(card).join('') : empty('No one is in the scene.', 'The cast list is a record of people actually met, not a character database.'))}
        ${absent.length ? section('Elsewhere', absent.map(card).join(''), { className: 'wf-section--muted' }) : ''}
        <form class="wf-form wf-form--grid" data-wf-form="cast">
            <label>Designation<input name="designation" placeholder="the scarred captain" required></label>
            <label>Name <small>(only if earned)</small><input name="name" placeholder="leave blank if unnamed"></label>
            <label>Kind<select name="kind"><option value="npc">npc</option><option value="creature">creature</option><option value="faction">faction</option></select></label>
            <label>Tier<input name="tier" value="Common"></label>
            <div class="wf-form-wide wf-form-actions"><button class="wf-btn" type="submit">Add to cast</button></div>
        </form>
        <details class="wf-details"><summary>${icon('code-merge')} Merge two entries</summary>
            <form class="wf-form" data-wf-form="merge"><input name="from" placeholder="merge this id or name"><input name="into" placeholder="into this id or name"><button class="wf-btn" type="submit">Merge</button></form>
        </details>`;
}

function snapshotRow(entity, owner, label) {
    if (!entity) return '';
    const resources = Object.entries(entity.resources || {}).map(([key, res]) => `
        <div class="wf-res-edit" data-snap-owner="${esc(owner)}" data-snap-kind="resource" data-snap-key="${esc(key)}">
            <label>${esc(res.label || key)} <input type="number" name="cur" value="${esc(res.cur)}" min="0"></label>
            <label class="wf-res-max">max <input type="number" name="max" value="${esc(res.max)}" min="0"></label>
        </div>`).join('');
    const stats = Object.entries(entity.stats || {}).map(([key, value]) => `
        <div class="wf-res-edit" data-snap-owner="${esc(owner)}" data-snap-kind="stat" data-snap-key="${esc(key)}">
            <label>${esc(key)} <input type="number" name="value" value="${esc(value)}"></label>
        </div>`).join('');
    return `<div class="wf-snapshot-entity"><h4>${esc(label)}</h4>${resources || '<p class="wf-muted wf-small">No trackers.</p>'}${stats}</div>`;
}

function snapshotEditor(entry) {
    const snapshot = entry.state;
    return `<form class="wf-form wf-snapshot-editor" data-wf-form="snapshot">
        <input type="hidden" name="index" value="${esc(entry.index)}">
        <p class="wf-muted wf-small">Editing the state recorded after this message. Saving updates this turn's snapshot; restore it to make it live.</p>
        ${snapshotRow(snapshot.hero, 'hero', displayName(snapshot.hero))}
        ${Object.values(snapshot.cast || {}).slice(0, 20).map(entity => snapshotRow(entity, entity.id, displayName(entity))).join('')}
        <div class="wf-form-actions"><button class="wf-btn wf-btn--primary" type="submit">Save turn state</button><button class="wf-btn" type="button" data-wf-action="cancel-snapshot">Cancel</button></div>
    </form>`;
}

function journalPanel(state, view) {
    const entries = (state.journal || []).slice().reverse();
    const adoption = view.adoption;
    const snapshots = view.snapshots || [];
    const editing = snapshots.find(entry => entry.index === view.snapshotIndex);
    const adoptionHtml = adoption ? section('Adoption review', `
        <article class="wf-card wf-adoption">
            <div class="wf-card-head"><b>${esc(adoption.label || 'Chat adopted')}</b>${pill('review', 'warn')}</div>
            <p>${esc(adoption.summary || 'The director read the recent transcript.')}</p>
            <div class="wf-counts">${(adoption.counts || []).map(c => `<span><b>${esc(c.value)}</b> ${esc(c.label)}</span>`).join('')}</div>
            <div class="wf-form-row"><button class="wf-btn wf-btn--primary" data-wf-action="apply-adoption">Apply to this chat</button><button class="wf-btn" data-wf-action="cancel-adoption">Cancel</button></div>
        </article>`) : '';
    const body = entries.length ? entries.map(entry => `<article class="wf-journal-entry">
        <div class="wf-journal-meta"><span>turn ${esc(entry.seq)}</span><span>${esc(entry.at ? new Date(entry.at).toLocaleString() : '')}</span></div>
        ${entry.summary ? `<p>${esc(entry.summary)}</p>` : ''}
        ${entry.error ? `<p class="wf-error">${esc(entry.error)}</p>` : ''}
        ${(entry.ops || []).length ? `<div class="wf-pills">${entry.ops.map(op => chipHtml({ kind: 'journal', label: op.label || op.op })).join('')}</div>` : ''}
    </article>`).join('') : empty('The journal is empty.', 'Each director pass leaves a receipt here.');
    const deathHtml = state.death ? section('The thread ends', `<article class="wf-death-card">
        <div class="wf-death-head"><span>GAME OVER</span><b>${esc(state.death.label || 'Life')} exhausted</b></div>
        <p class="wf-muted">${esc(state.death.cause || 'The last blow landed.')}</p>
        ${state.death.scene ? `<p class="wf-prose">${esc(state.death.scene)}</p>` : '<p class="wf-muted wf-small">The ending is still being written, or the scene call failed. Restore an earlier turn to return before it.</p>'}
        ${state.death.sceneError ? `<p class="wf-error">${esc(state.death.sceneError)}</p>` : ''}
        <p class="wf-muted wf-small">Restore an earlier turn below to step back before the end.</p>
    </article>`) : '';
    const timelineRows = snapshots.slice().reverse();
    const visibleTimeline = view.timelineAll ? timelineRows : timelineRows.slice(0, 12);
    const timeline = snapshots.length ? `<div class="wf-timeline">${visibleTimeline.map(entry => `<div class="wf-timeline-row ${editing?.index === entry.index ? 'is-active' : ''}">
        <div><b>Turn ${esc(entry.seq)}</b><small>message ${esc(entry.index)}${entry.summary ? ` · ${esc(truncate(entry.summary, 90))}` : ''}</small></div>
        <div class="wf-form-row"><button class="wf-btn wf-btn--small" data-wf-action="edit-snapshot" data-index="${esc(entry.index)}">Edit state</button><button class="wf-btn wf-btn--small" data-wf-action="rewind" data-index="${esc(entry.index)}">Restore</button></div>
    </div>`).join('')}</div>${snapshots.length > 12 ? `<div class="wf-form-row"><button class="wf-btn wf-btn--small wf-btn--ghost" data-wf-action="toggle-timeline">${view.timelineAll ? 'Show latest 12' : `Show all ${esc(snapshots.length)} turns`}</button></div>` : ''}` : '<p class="wf-muted wf-small">No turn snapshots yet. The first completed turn creates one.</p>';
    return `
        ${adoptionHtml}
        ${deathHtml}
        <div class="wf-form-row wf-form-row--split">
            <button class="wf-btn wf-btn--small" data-wf-action="adopt">Adopt this chat</button>
            <button class="wf-btn wf-btn--small" data-wf-action="export">Export JSON</button>
            <button class="wf-btn wf-btn--small" data-wf-action="import">Import JSON</button>
            <button class="wf-btn wf-btn--small" data-wf-action="retry-director">Retry last turn</button>
        </div>
        ${section('Timeline', timeline)}
        ${editing ? section(`Edit turn ${editing.seq}`, snapshotEditor(editing)) : ''}
        ${body}`;
}

function trackerDefinitionForm(state, def = null) {
    const value = def || { key: '', label: '', scope: 'hero', role: '', start: 100, max: 100, startFormula: '', maxFormula: '', cap: 0, visible: true, header: true, locked: false, unlimited: false };
    return `<form class="wf-form wf-form--grid" data-wf-form="tracker-def">
        <input type="hidden" name="key" value="${esc(value.key)}">
        <label>Key<input name="newKey" value="${esc(value.key)}" placeholder="resolve" ${def ? 'readonly' : 'required'}></label>
        <label>Label<input name="label" value="${esc(value.label)}" placeholder="Resolve"></label>
        <label>Scope<select name="scope"><option value="hero" ${value.scope === 'hero' ? 'selected' : ''}>hero</option><option value="npc" ${value.scope === 'npc' ? 'selected' : ''}>npc</option><option value="both" ${value.scope === 'both' ? 'selected' : ''}>both</option></select></label>
        <label>Role<select name="role"><option value="" ${!value.role ? 'selected' : ''}>none</option><option value="life" ${value.role === 'life' ? 'selected' : ''}>life (death at 0)</option></select></label>
        <label>Start / seed<input type="number" name="start" value="${esc(value.start)}" min="0"></label>
        <label>Start formula<input name="startFormula" value="${esc(value.startFormula || '')}" placeholder="max"></label>
        <label>Max<input type="number" name="max" value="${esc(value.max)}" min="0"></label>
        <label>Max formula<input name="maxFormula" value="${esc(value.maxFormula || '')}" placeholder="80 + level * 20"></label>
        <label>Cap / turn<input type="number" name="cap" value="${esc(value.cap || 0)}" min="0" title="0 means no cap"></label>
        <label class="wf-check"><input type="checkbox" name="visible" ${value.visible !== false ? 'checked' : ''}> Visible in sheet</label>
        <label class="wf-check"><input type="checkbox" name="header" ${value.header !== false ? 'checked' : ''}> Show in header</label>
        <label class="wf-check"><input type="checkbox" name="locked" ${value.locked ? 'checked' : ''}> Locked to the director</label>
        <label class="wf-check"><input type="checkbox" name="unlimited" ${value.unlimited ? 'checked' : ''}> Unlimited</label>
        <div class="wf-form-wide wf-form-actions"><button class="wf-btn" type="submit">${def ? 'Save tracker' : 'Add tracker'}</button>${def ? `<button class="wf-btn wf-btn--danger" type="button" data-wf-action="remove-tracker-def" data-key="${esc(def.key)}">Remove</button>` : ''}</div>
    </form>`;
}

function settingsPanel(state, view) {
    const settings = view.settings || {};
    const profiles = (view.profiles || [])
        .filter(p => /:free\b/i.test(p.model || '') || /\bfree\b/i.test(p.name || ''))
        .filter(p => !/glm/i.test(p.name || '') && !/glm/i.test(p.model || ''));
    const selected = profiles.find(p => p.id === settings.directorProfileId) || profiles[0];
    const profileOptions = profiles.map(p => `<option value="${esc(p.id)}" ${selected?.id === p.id ? 'selected' : ''}>${esc(p.name)} · ${esc(p.model)}</option>`).join('');
    const chroniclerOptions = `<option value="">Same as the director</option>${profiles.map(p => `<option value="${esc(p.id)}" ${settings.chroniclerProfileId === p.id ? 'selected' : ''}>${esc(p.name)} · ${esc(p.model)}</option>`).join('')}`;
    const continuityOptions = `<option value="">Same as the director</option>${profiles.map(p => `<option value="${esc(p.id)}" ${settings.continuityProfileId === p.id ? 'selected' : ''}>${esc(p.name)} · ${esc(p.model)}</option>`).join('')}`;
    const context = view.context || {};
    const tokens = Number(context.tokens) || 0;
    const tokenBudget = Number(context.budget) || 700;
    const pct = Math.min(100, Math.round((tokens / Math.max(1, tokenBudget)) * 100));
    const included = (context.sections || []).map(item => pill(item.id, 'accent')).join('');
    const dropped = (context.dropped || []).map(id => pill(id, 'warn')).join('');
    const active = state.active;
    const defs = trackerDefinitions(state);
    const definitionCards = defs.map(def => `<details class="wf-tracker-def-card"><summary><b>${esc(def.label)}</b><small>${esc(def.scope)}${def.role ? ` · ${esc(def.role)}` : ''} · ${def.unlimited ? 'unlimited' : def.maxFormula ? `formula ${esc(def.maxFormula)}` : `max ${esc(def.max)}`}${def.locked ? ' · locked' : ''}</small></summary>${trackerDefinitionForm(state, def)}</details>`).join('');
    const trackerSection = `<p class="wf-muted wf-small">Definitions govern every sheet in their scope. Start seeds new sheets; editing a definition keeps current values, while a lower Max clamps them. Formulas use level, xp, xpMax, day, seq, stats, and tracker keys such as hp or hp_max.</p>${definitionCards}<details class="wf-details"><summary>${icon('plus')} Add a world tracker</summary>${trackerDefinitionForm(state)}</details>`;
    return `
        ${section('Campaign', `
            <div class="wf-kv"><span>Chat</span><b>${esc(state.title || 'untitled')}</b></div>
            <div class="wf-kv"><span>World</span><b>${esc(state.world?.name || 'unnamed')}</b></div>
            <div class="wf-kv"><span>Template</span><b>${esc(state.world?.template || 'tier')}</b></div>
            <div class="wf-kv"><span>Naming</span><b>${state.world?.ritualRequired ? 'ritual required' : 'open'}</b></div>
            <div class="wf-form-row">${active ? '<button class="wf-btn wf-btn--danger" data-wf-action="end">End campaign</button>' : '<button class="wf-btn wf-btn--primary" data-wf-action="start">Start campaign</button>'}</div>
        `)}
        ${section('Director', `
            <form class="wf-form wf-form--grid" data-wf-form="settings">
                <label class="wf-form-wide">Profile<select name="directorProfileId">${profileOptions || '<option value="">No free profiles available</option>'}</select></label>
                <label class="wf-check"><input type="checkbox" name="autoDirector" ${settings.autoDirector ? 'checked' : ''}> Read every completed turn</label>
                <label class="wf-check"><input type="checkbox" name="strict" ${settings.strict ? 'checked' : ''}> Strict JSON repair pass</label>
                <label class="wf-check"><input type="checkbox" name="showEchoes" ${settings.showEchoes !== false ? 'checked' : ''}> Show per-message echoes</label>
                <label>Injection budget <input type="number" name="budget" value="${esc(settings.budget ?? 700)}" min="200" max="700"></label>
                <label>Max ops <input type="number" name="maxOps" value="${esc(settings.maxOps ?? 14)}" min="4" max="14"></label>
                <label>Memory cap / turn <input type="number" name="maxMemoryPerTurn" value="${esc(settings.maxMemoryPerTurn ?? 5)}" min="1" max="5"></label>
                <label>Fact cap / turn <input type="number" name="maxFactsPerTurn" value="${esc(settings.maxFactsPerTurn ?? 2)}" min="0" max="5"></label>
                <label class="wf-check"><input type="checkbox" name="autoLore" ${settings.autoLore !== false ? 'checked' : ''}> Read active World Info</label>
                <label>Lore entries / turn <input type="number" name="loreLimit" value="${esc(settings.loreLimit ?? 6)}" min="0" max="8"></label>
                <label class="wf-form-wide">Chronicler profile<select name="chroniclerProfileId">${chroniclerOptions}</select></label>
                <label class="wf-check"><input type="checkbox" name="autoChronicler" ${settings.autoChronicler !== false ? 'checked' : ''}> Keep a scene chronicle</label>
                <label>Chronicle every <input type="number" name="chronicleEvery" value="${esc(settings.chronicleEvery ?? 6)}" min="3" max="12"> turns</label>
                <label class="wf-form-wide">Continuity reviewer<select name="continuityProfileId">${continuityOptions}</select></label>
                <div class="wf-form-wide wf-form-actions"><button class="wf-btn wf-btn--primary" type="submit">Save settings</button></div>
            </form>
            <p class="wf-muted wf-small">Only free profiles are listed. The director defaults to OpenRouter Nemotron free; GLM Flash is never used.</p>
        `)}
        ${section('Context', `
            <div class="wf-context" aria-label="Context budget">
                <div class="wf-context-head"><b>${esc(tokens)} / ${esc(tokenBudget)} tokens</b><span>${esc(pct)}%</span></div>
                <div class="wf-context-bar"><span style="width:${esc(pct)}%"></span></div>
                <div class="wf-pills">${included || '<span class="wf-muted wf-small">Nothing injected yet.</span>'}</div>
                ${dropped ? `<div class="wf-context-dropped"><span class="wf-muted wf-small">Dropped for budget:</span>${dropped}</div>` : ''}
                ${context.omitted ? `<p class="wf-muted wf-small">${esc(context.omitted)} lines omitted or trimmed.</p>` : ''}
                <p class="wf-muted wf-small">Exact state is packed by priority; the narration contract is always last.</p>
                <details class="wf-details wf-context-preview"><summary>${icon('eye')} Preview injection</summary><pre>${esc(context.text || '')}</pre></details>
            </div>
        `)}
        ${section('Referee', `
            <form class="wf-form wf-form--grid" data-wf-form="referee">
                <label class="wf-check wf-form-wide"><input type="checkbox" name="checks" ${settings.checks !== false ? 'checked' : ''}> Let the player call checks</label>
                <label>Die<select name="checkDie"><option value="20" ${(settings.checkDie ?? 20) === 20 ? 'selected' : ''}>d20</option><option value="100" ${settings.checkDie === 100 ? 'selected' : ''}>d100</option></select></label>
                <label>Modifier<select name="checkMod"><option value="dnd" ${(settings.checkMod || 'dnd') === 'dnd' ? 'selected' : ''}>d20 modifier</option><option value="raw" ${settings.checkMod === 'raw' ? 'selected' : ''}>raw stat</option></select></label>
                <label>Default DC<input type="number" name="checkDc" value="${esc(settings.checkDc ?? 12)}" min="0"></label>
                <div class="wf-form-wide wf-form-actions"><button class="wf-btn wf-btn--primary" type="submit">Save referee</button></div>
            </form>
            <p class="wf-muted wf-small">Checks are rolled locally before generation, not by the model. A spent tracker is optional. The result enters the reply as fiction; the prose never names the die or the number.</p>
        `)}
        ${section('Trackers', trackerSection)}
        ${section('Adoption', `
            <p class="wf-muted">Read the recent transcript once and build a state you can review before it touches the chat.</p>
            <button class="wf-btn" data-wf-action="adopt">Adopt this chat…</button>
            <p class="wf-muted wf-small">No RPG-Engine import in this version. Raw transcript only.</p>
        `)}
        ${section('Data', `
            <div class="wf-form-row"><button class="wf-btn" data-wf-action="export">Export JSON</button><button class="wf-btn" data-wf-action="import">Import JSON</button></div>
            <p class="wf-muted wf-small">State lives in this chat's metadata. Export is a portable snapshot; import replaces the current state after confirmation.</p>
        `)}
        <div class="wf-settings-foot">Wayfarer 0.1.0 · ${selected ? esc(selected.model) : 'no profile'} · schema ${esc(state.schema || 1)}</div>`;
}

function startPanel(state, view) {
    const characterName = view.characterName || '';
    const heroName = view.userName || 'the protagonist';
    return `
        <div class="wf-start">
            <div class="wf-start-mark">W</div>
            <h2>${state?.active ? 'Start a new campaign' : 'Start a campaign'}</h2>
            <p>${state?.active
        ? 'This replaces the current Wayfarer state in this chat. The chat itself is untouched.'
        : 'Wayfarer stays dormant until you choose this chat. The chat, swipes, branches, and group behavior are untouched.'}</p>
            <form class="wf-form wf-form--grid" data-wf-form="start">
                <label class="wf-form-wide">Campaign title<input name="title" value="${esc(characterName || '')}" placeholder="The Ashen Crown"></label>
                <label>Hero name<input name="heroName" value="${esc(heroName)}" placeholder="Your name"></label>
                <label>World name<input name="world" placeholder="ReVardanis"></label>
                <label>Sheet<select name="template"><option value="tier">Tier ladder</option><option value="d20">d20 sheet</option><option value="freeform">Freeform</option></select></label>
                <label class="wf-check wf-form-wide"><input type="checkbox" name="ritual"> Monsters stay nameless until a ritual naming</label>
                <div class="wf-form-wide wf-form-actions"><button class="wf-btn wf-btn--primary" type="submit">${state?.active ? 'Start new campaign' : 'Start campaign'}</button><button class="wf-btn" type="button" data-wf-action="adopt">Adopt existing chat instead</button></div>
            </form>
            <p class="wf-muted wf-small">The hero starts from the selected character. You can edit every field afterwards.</p>
        </div>`;
}

export function panelHtml(tab, state, view = {}) {
    if (tab === 'start') return startPanel(state, view);
    if (!state?.active && tab !== 'settings') return startPanel(state, view);
    switch (tab) {
        case 'hero': return heroPanel(state, view);
        case 'map': return mapPanel(state, view);
        case 'threads': return threadsPanel(state);
        case 'memory': return memoryPanel(state, view);
        case 'cast': return castPanel(state, view);
        case 'journal': return journalPanel(state, view);
        case 'settings': return state.active ? settingsPanel(state, view) : startPanel(state, view);
        default: return heroPanel(state, view);
    }
}

export function presentNames(state) {
    return presentEntities(state).map(displayName);
}
