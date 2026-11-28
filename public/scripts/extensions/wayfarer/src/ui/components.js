import { esc, initials, safeStr, truncate } from '../util.js';
import { displayName } from '../entities.js';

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

export function barHtml(resource) {
    const max = Math.max(0, Number(resource?.max) || 0);
    const cur = Math.max(0, Math.min(Number(resource?.cur) || 0, max));
    const pct = max ? Math.round((cur / max) * 100) : 0;
    return `<div class="wf-bar" title="${esc(`${resource?.label || 'Resource'} ${cur}/${max}`)}">
        <span class="wf-bar-label">${esc(resource?.label || '')}</span>
        <span class="wf-bar-track"><span class="wf-bar-fill" style="width:${pct}%"></span></span>
        <span class="wf-bar-num">${cur}/${max}</span>
    </div>`;
}

export function barsHtml(entity) {
    const resources = Object.values(entity?.resources || {});
    if (!resources.length) return '';
    return `<div class="wf-bars">${resources.map(barHtml).join('')}</div>`;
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

export function echoHtml(entry) {
    if (!entry || !Array.isArray(entry.chips) || !entry.chips.length) return '';
    const seen = new Set();
    const unique = entry.chips.filter(chip => {
        const key = `${chip?.kind || ''}|${chip?.label || ''}|${chip?.detail || ''}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
    const chips = unique.slice(0, 6).map(chipHtml).join('');
    const more = unique.length > 6 ? `<span class="wf-chip wf-chip--more">+${unique.length - 6}</span>` : '';
    return `<div class="wf-echo" data-seq="${esc(entry.seq ?? '')}">${chips}${more}</div>`;
}

export function statGrid(entity) {
    const stats = Object.entries(entity?.stats || {});
    if (!stats.length) return '';
    return `<div class="wf-stats">${stats.map(([key, value]) => `<div class="wf-stat"><span>${esc(key)}</span><b>${esc(value)}</b></div>`).join('')}</div>`;
}

export function resourceEditor(entity) {
    return Object.entries(entity?.resources || {}).map(([key, res]) => `
        <div class="wf-res-edit" data-res="${esc(key)}">
            <label>${esc(res.label)} <input type="number" name="res_${esc(key)}" value="${esc(res.cur)}" min="0" max="${esc(res.max)}"></label>
            <label class="wf-res-max">max <input type="number" name="resmax_${esc(key)}" value="${esc(res.max)}" min="0"></label>
        </div>`).join('');
}
