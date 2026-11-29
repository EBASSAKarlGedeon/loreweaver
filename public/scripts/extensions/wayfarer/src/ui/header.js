import { esc } from '../util.js';
import { displayName } from '../entities.js';
import { avatarHtml, barsHtml, icon } from './components.js';

export function headerHtml(state, { busy = false, error = '', tab = 'hero' } = {}) {
    if (!state?.active) {
        return `<div class="wf-hud-inner wf-hud-inner--dormant">
            <div class="wf-brand-mark">W</div>
            <div class="wf-dormant-copy"><b>Wayfarer</b><small>The campaign surface is dormant in this chat.</small></div>
            <button class="wf-btn wf-btn--primary" data-wf-action="start">Start campaign</button>
        </div>`;
    }
    const hero = state.hero;
    const scene = state.scene || {};
    const sceneBits = [scene.location, scene.time, scene.weather].filter(Boolean);
    const status = busy ? 'busy' : error ? 'error' : '';
    const check = state.lastCheck || state.pendingCheck;
    const death = state.death;
    return `<div class="wf-hud-inner${death ? ' is-dead' : ''}">
        <button class="wf-hero-chip" data-wf-action="open" data-wf-tab="hero" title="Open the hero sheet">
            ${avatarHtml(hero, { size: 'sm' })}
            <span class="wf-hero-id">
                <span class="wf-hero-name">${esc(displayName(hero))}</span>
                <span class="wf-hero-sub">${esc(hero.tier || 'Unranked')}${hero.level ? ` · L${esc(hero.level)}` : ''}</span>
            </span>
            ${death ? '<span class="wf-death-badge">FALLEN</span>' : ''}
        </button>
        <div class="wf-hud-vitals">${barsHtml(hero, state, { headerOnly: true })}</div>
        <div class="wf-hud-scene">
            <span class="wf-scene-loc">${icon('location-dot')} ${esc(sceneBits[0] || 'Unmapped')}</span>
            <span class="wf-scene-sub">${esc([scene.time, scene.weather].filter(Boolean).join(' · ') || `Day ${scene.day || 1}`)}</span>
        </div>
        <div class="wf-hud-actions">
            ${check ? `<button class="wf-icon-btn wf-check-pip ${check.success || check.critical ? 'is-up' : 'is-down'}" data-wf-action="open" data-wf-tab="hero" title="${esc((check.stat || 'check').toUpperCase())} check: ${esc(check.total)} vs DC ${esc(check.dc)}">${icon('dice-d20')}<span>${esc(check.roll)}</span></button>` : ''}
            <button class="wf-icon-btn" data-wf-action="open" data-wf-tab="map" title="Map">${icon('map')}</button>
            <button class="wf-icon-btn" data-wf-action="open" data-wf-tab="threads" title="Threads">${icon('diagram-project')}</button>
            <button class="wf-icon-btn" data-wf-action="open" data-wf-tab="memory" title="Memory">${icon('brain')}</button>
            <button class="wf-icon-btn" data-wf-action="open" data-wf-tab="cast" title="Cast">${icon('users')}</button>
            <button class="wf-icon-btn wf-icon-btn--accent ${tab ? 'is-active' : ''}" data-wf-action="toggle-dock" title="Open Wayfarer">
                ${busy ? '<span class="wf-spinner"></span>' : icon('book-open')}
            </button>
        </div>
        <span class="wf-hud-status ${status}" title="${esc(error || (busy ? 'Director is reading the turn' : 'Wayfarer ready'))}"></span>
    </div>`;
}
