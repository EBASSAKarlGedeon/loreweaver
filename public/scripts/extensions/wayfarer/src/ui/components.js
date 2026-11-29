import { esc, initials, safeStr, truncate } from '../util.js';
import { displayName } from '../entities.js';
import { visibleTrackers } from '../trackers.js';
import { abilitySummary } from '../abilities.js';

export function avatarUrl(avatar) {
    const value = safeStr(avatar, 500);
    if (!value) return '';
    if (/^(https?:|data:|blob:|\/)/i.test(value)) return value;
    return '/characters/' + encodeURIComponent(value);
}

export function avatarHtml(entity, { size = 'md', fallback = '' } = {}) {
    const src = avatarUrl(entity?.avatar || fallback);
    const label = esc(initials(displayName(entity)));
    return `<span class="wf-avatar wf-avatar--${esc(size)}">${src ? `<img src="${esc(src)}" alt="" loading="lazy" onerror="this.remove()">` : ''}<span class="wf-avatar-fallback">${label}</span></span>`;
}

export function barHtml(resource, def = {}) {
    const unlimited = def?.unlimited === true || resource?.unlimited === true;
    const max = Math.max(0, Number(resource?.max) || 0);
    const cur = unlimited ? Math.max(0, Number(resource?.cur) || 0) : Math.max(0, Math.min(Number(resource?.cur) || 0, max));
    const pct = !unlimited && max ? Math.round((cur / max) * 100) : 0;
    const value = unlimited ? `${cur}` : `${cur}/${max}`;
    const lock = def?.locked ? '<span class="wf-bar-lock" title="Locked"><i class="fa-solid fa-lock"></i></span>' : '';
    return `<div class="wf-bar${unlimited ? ' wf-bar--unlimited' : ''}" title="${esc(`${resource?.label || 'Resource'} ${value}`)}">
        <span class="wf-bar-label">${lock}${esc(resource?.label || '')}</span>
        <span class="wf-bar-track"><span class="wf-bar-fill" style="width:${pct}%"></span></span>
        <span class="wf-bar-num">${value}</span>
    </div>`;
}

export function barsHtml(entity, state = null, { headerOnly = false, includeHidden = false } = {}) {
    const trackers = state
        ? visibleTrackers(state, entity, { headerOnly, includeHidden })
        : Object.entries(entity?.resources || {}).map(([key, resource]) => ({ key, resource, def: {} }));
    if (!trackers.length) return '';
    return `<div class="wf-bars">${trackers.map(item => barHtml(item.resource, item.def)).join('')}</div>`;
}

export function pill(text, tone = '') {
    if (!text) return '';
    return `<span class="wf-pill${tone ? ` wf-pill--${esc(tone)}` : ''}">${esc(text)}</span>`;
}

export function section(title, body, { action = '', className = '' } = {}) {
    return `<section class="wf-section ${esc(className)}">
        <div class="wf-section-head"><h3>${esc(title)}</h3>${action}</div>
        ${body}
    </section>`;
}

export function empty(text, hint = '') {
    return `<div class="wf-empty"><div class="wf-empty-mark">◇</div><p>${esc(text)}</p>${hint ? `<small>${esc(hint)}</small>` : ''}</div>`;
}

export function icon(name) {
    return `<i class="fa-solid fa-${esc(name)}" aria-hidden="true"></i>`;
}

export function quote(text) {
    if (!text) return '';
    return `<div class="wf-quote">“${esc(truncate(text, 240))}”</div>`;
}

function deltaHtml(chip) {
    const delta = Number(chip?.delta);
    if (!Number.isFinite(delta) || delta === 0) return '';
    const sign = delta > 0 ? '+' : '−';
    const tone = delta > 0 ? 'up' : 'down';
    return `<span class="wf-chip-delta wf-chip-delta--${tone}">${sign}${Math.abs(delta)}</span>`;
}

export function chipHtml(chip) {
    return `<span class="wf-chip wf-chip--${esc(chip?.kind || 'default')}" title="${esc(chip?.detail || '')}"><span class="wf-chip-label">${esc(chip?.label || 'Changed')}</span>${deltaHtml(chip)}</span>`;
}

function awardHtml(entry) {
    const awards = Array.isArray(entry?.awards) ? entry.awards.slice(0, 3) : [];
    if (!awards.length) return '';
    return awards.map(award => `<span class="wf-award" title="${esc(award.ability?.text || '')}"><b>ABILITY AWARDED</b>${esc(award.ability?.name || 'Ability')}</span>`).join('');
}

export function echoHtml(entry) {
    if (!entry) return '';
    const sourceChips = Array.isArray(entry.chips) ? entry.chips : [];
    const awards = Array.isArray(entry.awards) ? entry.awards : [];
    if (!sourceChips.length && !awards.length) return '';
    const seen = new Set();
    const unique = sourceChips.filter(chip => {
        const key = `${chip?.kind || ''}|${chip?.label || ''}|${chip?.detail || ''}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
    const chips = unique.slice(0, 6).map(chipHtml).join('');
    const more = unique.length > 6 ? `<span class="wf-chip wf-chip--more">+${unique.length - 6}</span>` : '';
    return `<div class="wf-echo" data-seq="${esc(entry.seq ?? '')}">${chips}${more}${awardHtml(entry)}</div>`;
}

export function endingHtml(state) {
    const death = state?.death;
    if (!death) return '';
    return `<div class="wf-ending-card">
        <div class="wf-ending-mark">${icon('skull')}</div>
        <p class="wf-ending-kicker">THE THREAD ENDS</p>
        <h2>${esc(state.hero?.name || death.label || 'The last page')}</h2>
        <p class="wf-muted">${esc(death.cause || 'The last blow landed.')}</p>
        ${death.scene ? `<div class="wf-ending-prose">${esc(death.scene).split('\n').filter(Boolean).map(paragraph => `<p>${paragraph}</p>`).join('')}</div>` : `<p class="wf-ending-wait">${death.sceneError ? `The ending could not be written: ${esc(death.sceneError)}` : 'The last page is being written…'}</p>`}
        <div class="wf-form-row">
            <button class="wf-btn wf-btn--primary" data-wf-action="open" data-wf-tab="journal">Read the ending</button>
            <button class="wf-btn wf-btn--ghost" data-wf-action="dismiss-ending">Look back</button>
        </div>
        <p class="wf-ending-note">Restore an earlier turn in the journal to return before the end.</p>
    </div>`;
}
export function abilityForm(entity, ability = null, owner = 'hero') {
    const value = ability || { id: '', name: '', text: '', kind: 'passive', stat: '', bonus: 0, costKey: '', costAmount: 0 };
    const costs = Object.entries(entity?.resources || {}).map(([key, res]) => `<option value="${esc(key)}" ${value.costKey === key ? 'selected' : ''}>${esc(res.label || key)}</option>`).join('');
    return `<form class="wf-form wf-form--grid wf-ability-form" data-wf-form="ability">
        <input type="hidden" name="owner" value="${esc(owner)}">
        <input type="hidden" name="ability_id" value="${esc(value.id)}">
        <label>Name<input name="name" value="${esc(value.name)}" placeholder="Ash-sight" required></label>
        <label>Kind<select name="kind"><option value="passive" ${value.kind !== 'active' ? 'selected' : ''}>passive</option><option value="active" ${value.kind === 'active' ? 'selected' : ''}>active</option></select></label>
        <label>Stat<input name="stat" value="${esc(value.stat || '')}" placeholder="wits"></label>
        <label>Bonus<input type="number" name="bonus" value="${esc(value.bonus || 0)}" min="-20" max="20"></label>
        <label>Cost tracker<select name="costKey"><option value="">none</option>${costs}</select></label>
        <label>Cost amount<input type="number" name="costAmount" value="${esc(value.costAmount || 0)}" min="0"></label>
        <label class="wf-form-wide">Description<textarea name="text" rows="2">${esc(value.text || '')}</textarea></label>
        <div class="wf-form-wide wf-form-actions"><button class="wf-btn wf-btn--small" type="submit">${ability ? 'Save ability' : 'Add ability'}</button></div>
    </form>`;
}

export function abilityList(entity, owner = 'hero') {
    const abilities = entity?.abilities || [];
    const rows = abilities.map(ability => `<li class="wf-ability-row">
        <div class="wf-ability-head">
            <div><b>${esc(ability.name)}</b><small>${esc(abilitySummary(ability))}</small></div>
            <button class="wf-res-remove" type="button" data-wf-action="remove-ability" data-owner="${esc(owner)}" data-id="${esc(ability.id)}" title="Remove ${esc(ability.name)}">×</button>
        </div>
        ${ability.text ? `<p class="wf-muted wf-small">${esc(truncate(ability.text, 220))}</p>` : ''}
        <details class="wf-details wf-ability-edit"><summary>${icon('pen-to-square')} Edit</summary>${abilityForm(entity, ability, owner)}</details>
    </li>`).join('');
    return `${rows ? `<ul class="wf-list wf-ability-list">${rows}</ul>` : '<p class="wf-muted wf-small">No abilities recorded yet.</p>'}
        <details class="wf-details"><summary>${icon('plus')} Add ability</summary>${abilityForm(entity, null, owner)}</details>`;
}
export function statGrid(entity) {
    const stats = Object.entries(entity?.stats || {});
    if (!stats.length) return '';
    return `<div class="wf-stats">${stats.map(([key, value]) => `<div class="wf-stat"><span>${esc(key)}</span><b>${esc(value)}</b></div>`).join('')}</div>`;
}

export function resourceEditor(entity, { trackers = [], owner = '' } = {}) {
    return Object.entries(entity?.resources || {}).map(([key, res]) => {
        const def = trackers.find(tracker => tracker.key === key) || {};
        const scope = owner ? ` data-owner="${esc(owner)}"` : '';
        const hidden = def.visible === false ? ' <span class="wf-muted wf-small">hidden</span>' : '';
        return `
        <div class="wf-res-edit" data-res="${esc(key)}"${scope}>
            <label>${esc(res.label)}${hidden} <input type="number" name="res_${esc(key)}" value="${esc(res.cur)}" min="0" ${def.unlimited ? '' : `max="${esc(res.max)}"`}></label>
            <label class="wf-res-max">max <input type="number" name="resmax_${esc(key)}" value="${esc(res.max)}" min="0"></label>
            <button class="wf-res-remove" type="button" data-wf-action="${owner ? 'remove-npc-resource' : 'remove-resource'}" data-key="${esc(key)}"${owner ? ` data-id="${esc(owner)}"` : ''} title="Remove ${esc(res.label)}">×</button>
        </div>`;
    }).join('');
}

export function statEditor(entity, { owner = '' } = {}) {
    const entries = Object.entries(entity?.stats || {});
    if (!entries.length) return '<p class="wf-muted wf-small">No stats yet.</p>';
    return entries.map(([key, value]) => `
        <div class="wf-res-edit" data-stat="${esc(key)}">
            <label>${esc(key)} <input type="number" name="stat_${esc(key)}" value="${esc(value)}"></label>
            <button class="wf-res-remove" type="button" data-wf-action="${owner ? 'remove-npc-stat' : 'remove-stat'}" data-key="${esc(key)}"${owner ? ` data-id="${esc(owner)}"` : ''} title="Remove ${esc(key)}">×</button>
        </div>`).join('');
}
