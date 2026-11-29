import { esc } from '../util.js';
import { icon } from './components.js';
import { panelHtml } from './panels.js';

export const TABS = [
    { id: 'hero', label: 'Hero', icon: 'user' },
    { id: 'map', label: 'Map', icon: 'map' },
    { id: 'threads', label: 'Threads', icon: 'diagram-project' },
    { id: 'memory', label: 'Memory', icon: 'brain' },
    { id: 'cast', label: 'Cast', icon: 'users' },
    { id: 'journal', label: 'Journal', icon: 'book' },
    { id: 'settings', label: 'Settings', icon: 'gear' },
    { id: 'start', label: 'Start', icon: 'play' },
];

export function dockHtml(state, view = {}) {
    const active = state?.active;
    const tab = TABS.some(t => t.id === view.tab) ? view.tab : (active ? 'hero' : 'start');
    const tabs = TABS.map(t => `<button class="wf-tab ${tab === t.id ? 'is-active' : ''}" data-wf-action="tab" data-tab="${t.id}" title="${esc(t.label)}">${icon(t.icon)}<span>${esc(t.label)}</span></button>`).join('');
    const error = view.error || state?.director?.lastError || '';
    const busy = view.busy;
    return `<div class="wf-dock-head">
        <div class="wf-dock-brand"><span class="wf-mark">W</span><div><b>Wayfarer</b><small>${active ? esc(state.title || 'campaign') : 'dormant'}</small></div></div>
        <button class="wf-icon-btn" data-wf-action="close" title="Close">${icon('xmark')}</button>
    </div>
    ${state?.death ? `<button class="wf-dock-death" data-wf-action="tab" data-tab="journal">${icon('skull')} <span><b>The thread ends</b><small>Read the ending · restore a turn to return</small></span></button>` : ''}
    <nav class="wf-tabs" aria-label="Wayfarer panels">${tabs}</nav>
    <div class="wf-dock-body">${panelHtml(tab, state, { ...view, tab })}</div>
    <div class="wf-dock-foot">
        <span class="wf-foot-dot ${busy ? 'is-busy' : error ? 'is-error' : ''}"></span>
        <span class="wf-foot-text">${esc(busy ? 'Director is reading the turn…' : error ? error : active ? 'Watching this chat' : 'Dormant')}</span>
        <span class="wf-foot-count">${active ? `${esc(state.seq || 0)} turns` : ''}</span>
    </div>`;
}

export function scrimHtml() {
    return '<div class="wf-scrim" data-wf-action="close" aria-hidden="true"></div>';
}
