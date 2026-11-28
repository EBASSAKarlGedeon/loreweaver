import { esc, safeStr, truncate } from '../util.js';
import { displayName, presentEntities } from '../entities.js';
import { avatarHtml, barsHtml, chipHtml, empty, icon, pill, quote, resourceEditor, section, statGrid } from './components.js';

function heroPanel(state) {
    const hero = state.hero;
    const aliases = (hero.aliases || []).map(a => pill(a)).join('');
    const titles = (hero.titles || []).map(t => pill(t, 'title')).join('');
    const abilities = (hero.abilities || []).length
        ? `<ul class="wf-list">${hero.abilities.map(ab => `<li><b>${esc(ab.name)}</b>${ab.text ? `<small>${esc(truncate(ab.text, 180))}</small>` : ''}</li>`).join('')}</ul>`
        : empty('No abilities recorded yet.', 'The director adds them when the fiction grants them.');
    const conditions = (hero.conditions || []).length
        ? `<div class="wf-pills">${hero.conditions.map(c => pill(c, 'warn')).join('')}</div>`
        : '<p class="wf-muted">No conditions.</p>';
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
        ${barsHtml(hero)}
        ${section('Stats', statGrid(hero) || '<p class="wf-muted">No numeric stats in this world.</p>')}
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
                <div class="wf-form-wide">${resourceEditor(hero)}</div>
                <label>Aliases <small>(comma separated)</small><input name="aliases" value="${esc((hero.aliases || []).join(', '))}"></label>
                <label>Titles <small>(comma separated)</small><input name="titles" value="${esc((hero.titles || []).join(', '))}"></label>
                <label class="wf-form-wide">Notes<textarea name="notes" rows="4">${esc(hero.notes)}</textarea></label>
                <div class="wf-form-wide wf-form-actions"><button class="wf-btn wf-btn--primary" type="submit">Save sheet</button></div>
            </form>
        </details>`;
}

function mapPanel(state) {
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
    const open = (state.threads || []).filter(t => t.status === 'open');
    const closed = (state.threads || []).filter(t => t.status !== 'open').slice(-6).reverse();
    const card = (thread, isOpen) => `
        <article class="wf-card wf-thread ${isOpen ? '' : 'is-closed'}">
            <div class="wf-card-head"><b>${esc(thread.title)}</b>${pill(thread.kind || 'thread', isOpen ? 'accent' : '')}</div>
            <div class="wf-meta-line">${isOpen ? `opened ${esc(Math.max(0, (state.seq || 0) - (thread.openedSeq || 0)))} turns ago` : 'resolved'}</div>
            ${quote(thread.evidence)}
            ${isOpen ? `<button class="wf-btn wf-btn--small" data-wf-action="resolve-thread" data-id="${esc(thread.id)}">Resolve</button>` : ''}
        </article>`;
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
        return `<article class="wf-card wf-memory">
            <div class="wf-card-head"><b>${esc(truncate(m.text, 220))}</b>${pill(m.kind || 'fact', m.manual ? 'title' : 'accent')}</div>
            <div class="wf-meta-line">${m.manual ? 'manual note' : (m.source === 'adoption' ? 'adoption' : `turn ${esc(m.seq)}`)}${witnesses ? ` · witness: ${esc(witnesses)}` : ''}</div>
            ${quote(m.quote)}
            <button class="wf-btn wf-btn--small wf-btn--ghost" data-wf-action="archive-memory" data-id="${esc(m.id)}">${m.archived ? 'Unarchive' : 'Archive'}</button>
        </article>`;
    }).join('') : empty('Nothing witnessed yet.', 'Memory records what a character actually saw, not everything that happened.');
    return `
        <div class="wf-segmented">${filters}</div>
        ${body}
        <form class="wf-form" data-wf-form="memory">
            <textarea name="text" rows="2" placeholder="Record something the hero witnessed…" required></textarea>
            <div class="wf-form-row"><input name="witnesses" placeholder="Witnesses (comma separated)"><button class="wf-btn" type="submit">Record</button></div>
        </form>`;
}

function castPanel(state, view) {
    const query = safeStr(view.castQuery, 80).toLowerCase();
    const all = Object.values(state.cast || {});
    const shown = all.filter(e => !query || [e.name, e.designation, ...(e.aliases || [])].join(' ').toLowerCase().includes(query));
    const present = shown.filter(e => (state.present || []).includes(e.id));
    const absent = shown.filter(e => !(state.present || []).includes(e.id));
    const card = entity => `<details class="wf-card wf-cast">
        <summary>
            ${avatarHtml(entity, { size: 'sm' })}
            <span class="wf-cast-id"><b>${esc(displayName(entity))}</b><small>${esc([entity.designation, entity.tier, entity.status].filter(Boolean).join(' · '))}</small></span>
            ${(entity.aliases || []).length ? pill(`aka ${entity.aliases[0]}`) : ''}
        </summary>
        <div class="wf-cast-body">
            ${(entity.titles || []).length ? `<div class="wf-pills">${entity.titles.map(t => pill(t, 'title')).join('')}</div>` : ''}
            ${entity.notes ? `<p class="wf-prose">${esc(entity.notes)}</p>` : '<p class="wf-muted">No notes.</p>'}
            <div class="wf-form-row">
                <button class="wf-btn wf-btn--small" data-wf-action="cast-enter" data-id="${esc(entity.id)}">${(state.present || []).includes(entity.id) ? 'Leave scene' : 'Enter scene'}</button>
            </div>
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

function journalPanel(state, view) {
    const entries = (state.journal || []).slice().reverse();
    const adoption = view.adoption;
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
    return `
        ${adoptionHtml}
        <div class="wf-form-row wf-form-row--split">
            <button class="wf-btn wf-btn--small" data-wf-action="adopt">Adopt this chat</button>
            <button class="wf-btn wf-btn--small" data-wf-action="export">Export JSON</button>
            <button class="wf-btn wf-btn--small" data-wf-action="import">Import JSON</button>
            <button class="wf-btn wf-btn--small" data-wf-action="retry-director">Retry last turn</button>
        </div>
        ${body}`;
}

function settingsPanel(state, view) {
    const settings = view.settings || {};
    const profiles = (view.profiles || [])
        .filter(p => /:free\b/i.test(p.model || '') || /\bfree\b/i.test(p.name || ''))
        .filter(p => !/glm/i.test(p.name || '') && !/glm/i.test(p.model || ''));
    const selected = profiles.find(p => p.id === settings.directorProfileId) || profiles[0];
    const profileOptions = profiles.map(p => `<option value="${esc(p.id)}" ${selected?.id === p.id ? 'selected' : ''}>${esc(p.name)} · ${esc(p.model)}</option>`).join('');
    const active = state.active;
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
                <div class="wf-form-wide wf-form-actions"><button class="wf-btn wf-btn--primary" type="submit">Save settings</button></div>
            </form>
            <p class="wf-muted wf-small">Only free profiles are listed. The director defaults to OpenRouter Nemotron free; GLM Flash is never used.</p>
        `)}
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
        case 'hero': return heroPanel(state);
        case 'map': return mapPanel(state);
        case 'threads': return threadsPanel(state);
        case 'memory': return memoryPanel(state, view);
        case 'cast': return castPanel(state, view);
        case 'journal': return journalPanel(state, view);
        case 'settings': return state.active ? settingsPanel(state, view) : startPanel(state, view);
        default: return heroPanel(state);
    }
}

export function presentNames(state) {
    return presentEntities(state).map(displayName);
}
