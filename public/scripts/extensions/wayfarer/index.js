// Wayfarer — a campaign surface that lives inside the chat.
// No second transcript, no standalone app: a header, a dock, and per-message echoes.

import { ConnectionManagerRequestService } from '../shared.js';
import { DEFAULT_SETTINGS, PROMPT_KEY } from './src/constants.js';
import { createCampaign, createEntity, normalizeState } from './src/schema.js';
import { applyOps } from './src/ops.js';
import { buildInjection } from './src/snapshot.js';
import { runDirector, summarizeOps } from './src/director.js';
import { runAdoption } from './src/adopt.js';
import { findEntity, grantName, mergeEntities } from './src/entities.js';
import { headerHtml } from './src/ui/header.js';
import { dockHtml } from './src/ui/dock.js';
import { echoHtml } from './src/ui/components.js';
import { debounce, safeStr, safeInt, clamp, uid } from './src/util.js';

const LOG = '[wayfarer]';
const STATE_KEY = 'wayfarer';

let state = normalizeState(null);
let settings = { ...DEFAULT_SETTINGS };
let view = {
    tab: 'hero',
    dockOpen: false,
    busy: false,
    error: '',
    memoryFilter: 'all',
    castQuery: '',
    adoption: null,
    characterName: '',
    userName: '',
};
let booted = false;
let dom = { hud: null, dock: null, scrim: null, toast: null };
let toastTimer = null;

function ctx() {
    return SillyTavern.getContext();
}

function profiles() {
    const list = ctx().extensionSettings?.connectionManager?.profiles || [];
    return list
        .filter(p => p && p.id)
        .filter(p => /:free\b/i.test(String(p.model || '')) || /\bfree\b/i.test(String(p.name || '')))
        .filter(p => !/glm/i.test(String(p.name || '')) && !/glm/i.test(String(p.model || '')))
        .map(p => ({ id: p.id, name: p.name || p.id, model: p.model || '' }));
}

function resolveProfileId() {
    const list = profiles();
    const selected = list.find(p => p.id === settings.directorProfileId);
    if (selected) return selected.id;
    const fallback = list.find(p => p.id === DEFAULT_SETTINGS.directorProfileId) || list[0];
    if (fallback) {
        settings.directorProfileId = fallback.id;
        return fallback.id;
    }
    return null;
}

function transport(profileId, messages, maxTokens, { signal = null } = {}) {
    return ConnectionManagerRequestService.sendRequest(profileId, messages, maxTokens, {
        stream: false,
        extractData: false,
        includePreset: false,
        includeInstruct: false,
        signal,
    }, {
        // Nemotron is a reasoning model. This top-level flag reaches the
        // OpenRouter body builder; a nested reasoning object would be ignored
        // and the model can spend the whole budget thinking instead of replying.
        reasoning_effort: 'none',
    });
}

function loadSettings() {
    const c = ctx();
    c.extensionSettings.wayfarer = { ...DEFAULT_SETTINGS, ...(c.extensionSettings.wayfarer || {}) };
    settings = c.extensionSettings.wayfarer;
    settings.budget = clamp(settings.budget, 200, 700);
    settings.maxOps = clamp(settings.maxOps, 4, 14);
    settings.maxMemoryPerTurn = clamp(settings.maxMemoryPerTurn, 1, 5);
    if (!resolveProfileId()) {
        view.error = 'No free connection profile is available. Add one in Connection Manager.';
    }
}

function saveSettings() {
    const c = ctx();
    c.extensionSettings.wayfarer = settings;
    c.saveSettingsDebounced?.();
}

function loadState() {
    const c = ctx();
    const raw = c.chatMetadata?.[STATE_KEY];
    state = normalizeState(raw);
    if (state.active && !state.title) {
        const character = c.characters?.[c.characterId];
        state.title = character?.name || c.name2 || 'Campaign';
    }
}

function saveState({ immediate = false } = {}) {
    const c = ctx();
    c.chatMetadata[STATE_KEY] = state;
    if (immediate) c.saveMetadata?.();
    else c.saveMetadataDebounced?.();
}

function saveChatSoon() {
    const c = ctx();
    try {
        Promise.resolve(c.saveChat?.()).catch(error => console.warn(LOG, 'saveChat failed', error));
    } catch (error) {
        console.warn(LOG, 'saveChat failed', error);
    }
}

function ensureDom() {
    const sheld = document.getElementById('sheld');
    if (!sheld) return false;
    if (!dom.hud || !dom.hud.isConnected) {
        dom.hud = document.getElementById('wayfarer-hud') || document.createElement('div');
        dom.hud.id = 'wayfarer-hud';
        dom.hud.className = 'wf-hud';
        const chat = document.getElementById('chat');
        if (dom.hud.parentElement !== sheld) sheld.insertBefore(dom.hud, chat || null);
    }
    if (!dom.dock || !dom.dock.isConnected) {
        dom.dock = document.getElementById('wayfarer-dock') || document.createElement('aside');
        dom.dock.id = 'wayfarer-dock';
        dom.dock.className = 'wf-dock';
        dom.dock.setAttribute('aria-label', 'Wayfarer');
        if (dom.dock.parentElement !== sheld) sheld.appendChild(dom.dock);
    }
    if (!dom.scrim || !dom.scrim.isConnected) {
        dom.scrim = document.getElementById('wayfarer-scrim') || document.createElement('div');
        dom.scrim.id = 'wayfarer-scrim';
        dom.scrim.className = 'wf-scrim';
        dom.scrim.dataset.wfAction = 'close';
        if (dom.scrim.parentElement !== sheld) sheld.appendChild(dom.scrim);
    }
    if (!dom.toast || !dom.toast.isConnected) {
        dom.toast = document.getElementById('wayfarer-toast') || document.createElement('div');
        dom.toast.id = 'wayfarer-toast';
        dom.toast.className = 'wf-toast';
        if (dom.toast.parentElement !== document.body) document.body.appendChild(dom.toast);
    }
    return true;
}

function renderHeader() {
    if (!dom.hud) return;
    dom.hud.innerHTML = headerHtml(state, { busy: view.busy, error: view.error, tab: view.tab });
}

function renderDock() {
    if (!dom.dock) return;
    dom.dock.innerHTML = dockHtml(state, { ...view, settings, profiles: profiles() });
}

function render() {
    if (!ensureDom()) return;
    renderHeader();
    renderDock();
    const open = !!view.dockOpen;
    dom.dock.classList.toggle('is-open', open);
    dom.scrim.classList.toggle('is-open', open);
    const sheld = document.getElementById('sheld');
    if (sheld) {
        sheld.classList.toggle('wf-dock-open', open);
        sheld.classList.toggle('wf-campaign-active', !!state.active);
        const hudHeight = dom.hud?.offsetHeight || 0;
        sheld.style.setProperty('--wf-hud-height', `${hudHeight}px`);
    }
    updateInjection();
}

function toast(text, tone = '') {
    if (!dom.toast) return;
    dom.toast.textContent = text;
    dom.toast.className = `wf-toast is-visible${tone ? ` wf-toast--${tone}` : ''}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        dom.toast.classList.remove('is-visible');
    }, 3200);
}

function updateInjection() {
    const c = ctx();
    try {
        const text = state.active ? buildInjection(state, { budget: settings.budget }).text : '';
        c.setExtensionPrompt(PROMPT_KEY, text, 1, 4, false);
    } catch (error) {
        console.warn(LOG, 'prompt injection failed', error);
    }
}

function lastAssistantIndex() {
    const chat = ctx().chat || [];
    for (let i = chat.length - 1; i >= 0; i--) {
        const message = chat[i];
        if (message && !message.is_user && !message.is_system) return i;
    }
    return -1;
}

function messageExtra(message) {
    if (!message) return {};
    if (!message.extra || typeof message.extra !== 'string') return message.extra || (message.extra = {});
    try {
        message.extra = JSON.parse(message.extra);
    } catch {
        message.extra = {};
    }
    return message.extra;
}

function addEcho(index) {
    if (!settings.showEchoes) return;
    const chat = ctx().chat || [];
    const message = chat[index];
    const entry = message?.extra?.wayfarer;
    if (!entry) return;
    const block = document.querySelector(`#chat .mes[mesid="${index}"] .mes_block`);
    if (!block) return;
    block.querySelector('.wf-echo')?.remove();
    const html = echoHtml(entry);
    if (!html) return;
    block.insertAdjacentHTML('beforeend', html);
}

function removeAllEchoes() {
    document.querySelectorAll('.wf-echo').forEach(node => node.remove());
}

function addAllEchoes() {
    if (!state.active || !settings.showEchoes) {
        removeAllEchoes();
        return;
    }
    // Only rendered messages can carry an echo. Walking the DOM avoids
    // thousands of selector misses on very long chats.
    for (const node of document.querySelectorAll('#chat .mes[mesid]')) {
        addEcho(Number(node.getAttribute('mesid')));
    }
}

function markTimelineDirty(index, reason) {
    if (!state.active) return;
    if (index > state.lastMessageIndex) return;
    state.timelineDirty = true;
    const message = (ctx().chat || [])[index];
    if (message?.extra?.wayfarer) {
        delete message.extra.wayfarer;
        document.querySelector(`#chat .mes[mesid="${index}"] .wf-echo`)?.remove();
        saveChatSoon();
    }
    saveState();
    render();
    toast(`Timeline ${reason}. Wayfarer will rebuild on the next turn.`, 'warn');
}

const scheduledTurn = debounce((index) => {
    runTurn(index).catch(error => console.error(LOG, error));
}, 650);

function scheduleTurn(index) {
    if (!state.active || !settings.autoDirector) return;
    if (view.busy) {
        setTimeout(() => scheduleTurn(index), 900);
        return;
    }
    scheduledTurn(index);
}

async function runTurn(index) {
    if (!state.active || view.busy) return;
    const runState = state;
    const c = ctx();
    const chat = c.chat || [];
    const message = chat[index];
    if (!message || message.is_user || message.is_system) return;
    if (state.timelineDirty) {
        await rebuildTimeline(index);
        return;
    }
    if (state.lastMessageIndex >= index && message.extra?.wayfarer?.seq) return;

    const profileId = resolveProfileId();
    if (!profileId) {
        view.error = 'No free director profile. Choose one in Settings.';
        render();
        return;
    }

    view.busy = true;
    view.error = '';
    renderHeader();
    renderDock();
    try {
        const result = await runDirector({
            transport,
            profileId,
            state,
            chat,
            messageIndex: index,
            strict: !!settings.strict,
            maxTokens: 2048,
        });
        if (state !== runState || !state.active) {
            toast('Chat changed; director result discarded.', 'warn');
            return;
        }
        const seq = Math.max(1, (state.seq || 0) + 1);
        const scene = result.parsed.scene || {};
        const sceneKeys = ['location', 'region', 'time', 'weather', 'situation', 'day', 'advanceDay'];
        const hasScene = sceneKeys.some(key => scene[key] !== undefined && scene[key] !== '');
        const firstOps = [];
        if (hasScene) {
            firstOps.push({ op: 'scene.set', ...scene, evidence: result.parsed.summary || 'The scene advanced.' });
        }
        const opResult = applyOps(state, [...firstOps, ...(result.parsed.ops || [])], {
            seq,
            maxMemory: settings.maxMemoryPerTurn,
            source: 'director',
        });
        state.seq = seq;
        state.lastMessageIndex = index;
        state.timelineDirty = false;
        state.director.lastAt = new Date().toISOString();
        state.director.lastSummary = result.parsed.summary || '';
        state.director.lastError = opResult.errors.join('; ');
        state.director.mode = result.strictUsed ? 'strict' : 'turn';
        const chips = opResult.chips.slice(0, 8);
        if (result.strictUsed) chips.push({ kind: 'system', label: 'Strict repair used' });
        if (opResult.errors.length) chips.push({ kind: 'error', label: `${opResult.errors.length} op${opResult.errors.length === 1 ? '' : 's'} skipped` });
        messageExtra(message).wayfarer = {
            seq,
            at: new Date().toISOString(),
            summary: result.parsed.summary || '',
            chips,
        };
        state.journal.push({
            seq,
            at: new Date().toISOString(),
            messageIndex: index,
            summary: result.parsed.summary || summarizeOps(chips),
            ops: opResult.applied.map(item => ({ op: item.chip?.kind || 'op', label: item.chip?.label || 'Changed' })),
            error: opResult.errors.join('; '),
            mode: 'turn',
        });
        if (state.journal.length > 200) state.journal = state.journal.slice(-200);
        saveState({ immediate: true });
        await Promise.resolve(c.saveChat?.()).catch(() => {});
        addEcho(index);
        render();
        toast(`Turn ${seq} recorded…`, opResult.errors.length ? 'warn' : '');
    } catch (error) {
        if (state !== runState || !state.active) return;
        const messageText = safeStr(error?.message || error, 500);
        state.director.lastError = messageText;
        state.director.lastAt = new Date().toISOString();
        messageExtra(message).wayfarer = { error: messageText, chips: [{ kind: 'error', label: 'Director failed' }] };
        state.journal.push({
            seq: Math.max(1, state.seq || 0),
            at: new Date().toISOString(),
            messageIndex: index,
            summary: '',
            ops: [],
            error: messageText,
            mode: 'turn',
        });
        if (state.journal.length > 200) state.journal = state.journal.slice(-200);
        view.error = messageText;
        saveState({ immediate: true });
        await Promise.resolve(c.saveChat?.()).catch(() => {});
        addEcho(index);
        render();
        toast('Director failed. The turn is still in the chat; retry from the journal.', 'danger');
    } finally {
        view.busy = false;
        render();
    }
}

async function rebuildTimeline(index) {
    const profileId = resolveProfileId();
    if (!profileId) throw new Error('No free director profile.');
    const runState = state;
    view.busy = true;
    view.error = '';
    renderHeader();
    renderDock();
    try {
        const preview = await runAdoption({
            transport,
            profileId,
            state,
            chat: ctx().chat || [],
            limit: 30,
            replace: true,
        });
        if (state !== runState || !state.active) return;
        state = preview.state;
        state.timelineDirty = false;
        state.lastMessageIndex = index;
        state.adoption = {
            mode: 'rebuild',
            at: new Date().toISOString(),
            from: preview.slice.from,
            to: preview.slice.to,
            summary: preview.summary,
        };
        saveState({ immediate: true });
        render();
        toast('Timeline rebuilt from the last 30 turns.', 'warn');
    } catch (error) {
        if (state !== runState || !state.active) return;
        view.error = safeStr(error?.message || error, 500);
        state.director.lastError = view.error;
        saveState();
        render();
        toast('Rebuild failed. The old state is untouched.', 'danger');
    } finally {
        view.busy = false;
        render();
    }
}

async function startAdoption() {
    if (view.busy) {
        toast('Wait for the current read to finish.', 'warn');
        return;
    }
    if (state.active && state.seq > 0) {
        const ok = window.confirm('Adopting a chat replaces the current Wayfarer state after review. Continue?');
        if (!ok) return;
    }
    const c = ctx();
    const profileId = resolveProfileId();
    if (!profileId) {
        toast('No free director profile is available.', 'danger');
        return;
    }
    view.busy = true;
    view.error = '';
    view.tab = 'journal';
    view.dockOpen = true;
    render();
    const runState = state;
    try {
        const base = state.active ? state : createCampaign({
            heroName: c.name1 || view.userName || 'the protagonist',
            characterName: '',
            avatar: '',
            title: c.chatId || c.name2 || 'Adopted campaign',
            template: 'tier',
        });
        base.active = true;
        const preview = await runAdoption({
            transport,
            profileId,
            state: base,
            chat: c.chat || [],
            limit: 30,
            replace: true,
        });
        if (state !== runState) return;
        if (runState.active && !state.active) return;
        view.adoption = {
            state: preview.state,
            summary: preview.summary,
            counts: preview.counts,
            warnings: preview.warnings,
            label: 'Raw-chat adoption',
            from: preview.slice.from,
            to: preview.slice.to,
        };
        view.busy = false;
        render();
        toast('Adoption ready. Review it in the journal.', 'warn');
    } catch (error) {
        view.busy = false;
        view.error = safeStr(error?.message || error, 600);
        render();
        toast('Adoption failed. Nothing was changed.', 'danger');
    }
}

function applyAdoption() {
    const preview = view.adoption;
    if (!preview) return;
    state = preview.state;
    state.active = true;
    state.adoption = {
        mode: 'raw-chat',
        at: new Date().toISOString(),
        from: preview.from,
        to: preview.to,
        summary: preview.summary,
    };
    view.adoption = null;
    saveState({ immediate: true });
    render();
    addAllEchoes();
    toast('Campaign adopted. The state is yours now.');
}

function cancelAdoption() {
    view.adoption = null;
    render();
}

function exportState() {
    const payload = {
        app: 'wayfarer',
        version: 1,
        exportedAt: new Date().toISOString(),
        state,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `wayfarer-${(state.title || 'campaign').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    toast('Exported Wayfarer JSON.');
}

function importState() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.addEventListener('change', async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
            const payload = JSON.parse(await file.text());
            const raw = payload?.state || payload;
            const next = normalizeState(raw);
            if (!window.confirm('Replace this chat\'s Wayfarer state with the imported file?')) return;
            state = next;
            state.active = true;
            view.adoption = null;
            view.error = '';
            saveState({ immediate: true });
            render();
            addAllEchoes();
            toast('Imported Wayfarer state.');
        } catch (error) {
            toast(`Import failed: ${safeStr(error.message, 160)}`, 'danger');
        }
    });
    input.click();
}

function startCampaignFromForm(form) {
    if (state.active && !window.confirm('Start a new campaign? This replaces the current Wayfarer state in this chat.')) return;
    const data = Object.fromEntries(new FormData(form));
    const c = ctx();
    const character = c.characters?.[c.characterId];
    const title = safeStr(data.title || character?.name || c.name2 || 'New campaign', 160);
    state = createCampaign({
        heroName: safeStr(data.heroName || c.name1 || 'the protagonist', 120),
        characterName: character?.name || title,
        avatar: '',
        title,
        template: data.template || 'tier',
        ritualRequired: data.ritual === 'on',
        worldName: data.world || title,
    });
    view.tab = 'hero';
    view.dockOpen = true;
    view.error = '';
    view.adoption = null;
    saveState({ immediate: true });
    render();
    toast('Campaign started. The header is awake.');
}

function handleForm(form) {
    const kind = form.dataset.wfForm;
    const data = Object.fromEntries(new FormData(form));
    switch (kind) {
        case 'start':
            startCampaignFromForm(form);
            break;
        case 'hero': {
            const hero = state.hero;
            hero.name = safeStr(data.name, 120);
            hero.designation = safeStr(data.designation || hero.designation, 120);
            hero.tier = safeStr(data.tier || hero.tier, 40);
            hero.form = safeStr(data.form, 120);
            hero.notes = safeStr(data.notes, 2000);
            hero.aliases = safeStr(data.aliases, 500).split(',').map(x => x.trim()).filter(Boolean);
            hero.titles = safeStr(data.titles, 500).split(',').map(x => x.trim()).filter(Boolean);
            for (const row of form.querySelectorAll('[data-res]')) {
                const key = row.dataset.res;
                if (!hero.resources[key]) hero.resources[key] = { label: key.toUpperCase(), cur: 0, max: 100 };
                hero.resources[key].cur = safeInt(data[`res_${key}`], hero.resources[key].cur);
                hero.resources[key].max = Math.max(0, safeInt(data[`resmax_${key}`], hero.resources[key].max));
                hero.resources[key].cur = clamp(hero.resources[key].cur, 0, hero.resources[key].max);
            }
            saveState();
            render();
            toast('Hero sheet saved.');
            break;
        }
        case 'pin': {
            state.map.pins.push({
                id: uid('pin'),
                name: safeStr(data.name, 120),
                x: clamp(data.x, 0, 100),
                y: clamp(data.y, 0, 100),
                region: safeStr(data.region, 120),
                status: 'known',
                notes: safeStr(data.notes, 500),
            });
            saveState();
            render();
            break;
        }
        case 'thread': {
            const title = safeStr(data.title, 160);
            if (!title) break;
            state.threads.push({
                id: uid('thread'),
                title,
                kind: safeStr(data.kind || 'quest', 40),
                status: 'open',
                openedSeq: state.seq,
                closedSeq: null,
                evidence: 'Added by the player.',
                notes: '',
            });
            saveState();
            render();
            break;
        }
        case 'memory': {
            const text = safeStr(data.text, 800);
            if (!text) break;
            const witnesses = safeStr(data.witnesses, 400).split(',').map(x => x.trim()).filter(Boolean)
                .map(ref => findEntity(state, ref)?.id || ref);
            state.memory.push({
                id: uid('mem'),
                text,
                kind: 'note',
                witnesses: witnesses.length ? witnesses : [state.hero.id],
                quote: '',
                seq: state.seq,
                source: 'manual',
                manual: true,
                archived: false,
            });
            saveState();
            render();
            break;
        }
        case 'cast': {
            const entity = createEntity({
                kind: safeStr(data.kind || 'npc', 40),
                designation: safeStr(data.designation, 120),
                name: safeStr(data.name, 120),
                tier: safeStr(data.tier || 'Common', 40),
            });
            if (state.world.ritualRequired && entity.kind === 'creature') entity.name = '';
            entity.firstSeq = state.seq;
            entity.lastSeq = state.seq;
            entity.status = 'present';
            entity.met = true;
            state.cast[entity.id] = entity;
            if (!state.present.includes(entity.id)) state.present.push(entity.id);
            saveState();
            render();
            break;
        }
        case 'merge': {
            const result = mergeEntities(state, data.from, data.into);
            if (!result.ok) toast(result.error, 'danger');
            else {
                saveState();
                render();
                toast('Cast entries merged.');
            }
            break;
        }
        case 'cast-search':
            view.castQuery = safeStr(data.query, 80);
            render();
            break;
        case 'settings': {
            settings.directorProfileId = safeStr(data.directorProfileId, 80) || settings.directorProfileId;
            settings.autoDirector = data.autoDirector === 'on';
            settings.strict = data.strict === 'on';
            settings.showEchoes = data.showEchoes === 'on';
            if (settings.showEchoes) addAllEchoes();
            else removeAllEchoes();
            settings.budget = clamp(data.budget, 200, 700);
            settings.maxOps = clamp(data.maxOps, 4, 14);
            settings.maxMemoryPerTurn = clamp(data.maxMemoryPerTurn, 1, 5);
            saveSettings();
            view.error = '';
            render();
            toast('Wayfarer settings saved.');
            break;
        }
        default:
            break;
    }
}

function handleAction(action, target) {
    switch (action) {
        case 'start':
            view.tab = 'start';
            view.dockOpen = true;
            render();
            break;
        case 'open':
            view.tab = target.dataset.wfTab || 'hero';
            view.dockOpen = true;
            render();
            break;
        case 'tab':
            view.tab = target.dataset.tab || 'hero';
            render();
            break;
        case 'toggle-dock':
            view.dockOpen = !view.dockOpen;
            render();
            break;
        case 'close':
            view.dockOpen = false;
            render();
            break;
        case 'memory-filter':
            view.memoryFilter = target.dataset.filter || 'all';
            render();
            break;
        case 'resolve-thread': {
            const thread = state.threads.find(t => t.id === target.dataset.id);
            if (thread) {
                thread.status = 'resolved';
                thread.closedSeq = state.seq;
                saveState();
                render();
            }
            break;
        }
        case 'archive-memory': {
            const memory = state.memory.find(m => m.id === target.dataset.id);
            if (memory) {
                memory.archived = !memory.archived;
                saveState();
                render();
            }
            break;
        }
        case 'cast-enter': {
            const entity = state.cast[target.dataset.id];
            if (entity) {
                const isPresent = state.present.includes(entity.id);
                state.present = isPresent ? state.present.filter(id => id !== entity.id) : [...state.present, entity.id];
                entity.status = isPresent ? 'absent' : 'present';
                saveState();
                render();
            }
            break;
        }
        case 'confirm-proposal': {
            const proposal = state.proposals.find(p => p.id === target.dataset.id);
            if (!proposal) break;
            if (proposal.type === 'merge') {
                const result = mergeEntities(state, proposal.entityId, proposal.targetId);
                if (!result.ok) {
                    toast(result.error, 'danger');
                    break;
                }
            } else if (proposal.type === 'name') {
                const result = grantName(state, {
                    entity: proposal.entityId,
                    name: proposal.name,
                    aliases: proposal.aliases,
                    titles: proposal.titles,
                    ritual: true,
                    evidence: proposal.evidence,
                }, { seq: state.seq, manual: true });
                if (!result.ok) {
                    toast(result.error || result.warning || 'Could not grant the name.', 'danger');
                    break;
                }
            }
            proposal.status = 'confirmed';
            saveState();
            render();
            toast('Proposal confirmed.');
            break;
        }
        case 'dismiss-proposal': {
            const proposal = state.proposals.find(p => p.id === target.dataset.id);
            if (proposal) {
                proposal.status = 'dismissed';
                saveState();
                render();
            }
            break;
        }
        case 'adopt':
            startAdoption();
            break;
        case 'apply-adoption':
            applyAdoption();
            break;
        case 'cancel-adoption':
            cancelAdoption();
            break;
        case 'export':
            exportState();
            break;
        case 'import':
            importState();
            break;
        case 'retry-director': {
            const index = state.lastMessageIndex >= 0 ? state.lastMessageIndex : lastAssistantIndex();
            if (index >= 0) runTurn(index);
            break;
        }
        case 'end': {
            if (!window.confirm('End this campaign? The chat and its messages stay; Wayfarer stops watching.')) break;
            state.active = false;
            state.director.lastError = '';
            view.busy = false;
            view.adoption = null;
            view.dockOpen = false;
            removeAllEchoes();
            saveState({ immediate: true });
            render();
            toast('Campaign ended. Wayfarer is dormant in this chat.');
            break;
        }
        default:
            break;
    }
}

function onDocumentClick(event) {
    const target = event.target.closest?.('[data-wf-action]');
    if (!target) return;
    if (!target.closest('#wayfarer-hud, #wayfarer-dock, #wayfarer-scrim')) return;
    event.preventDefault();
    handleAction(target.dataset.wfAction, target);
}

function onDocumentSubmit(event) {
    const form = event.target.closest?.('form[data-wf-form]');
    if (!form) return;
    event.preventDefault();
    handleForm(form);
}

function onChatChanged() {
    loadState();
    view.busy = false;
    view.error = state.director?.lastError || '';
    view.adoption = null;
    view.castQuery = '';
    view.memoryFilter = 'all';
    view.characterName = ctx().characters?.[ctx().characterId]?.name || ctx().name2 || '';
    view.userName = ctx().name1 || '';
    render();
    addAllEchoes();
}

function bindEvents() {
    const c = ctx();
    c.eventSource.on(c.eventTypes.APP_READY, () => {
        loadSettings();
        onChatChanged();
    });
    c.eventSource.on(c.eventTypes.EXTENSION_SETTINGS_LOADED, () => {
        loadSettings();
        render();
    });
    c.eventSource.on(c.eventTypes.CHAT_CHANGED, onChatChanged);
    c.eventSource.on(c.eventTypes.CHAT_LOADED, onChatChanged);
    c.eventSource.on(c.eventTypes.MORE_MESSAGES_LOADED, () => addAllEchoes());
    c.eventSource.on(c.eventTypes.GENERATION_ENDED, (index) => {
        const resolved = Number.isFinite(Number(index)) ? Number(index) : lastAssistantIndex();
        scheduleTurn(resolved);
    });
    c.eventSource.on(c.eventTypes.CHARACTER_MESSAGE_RENDERED, (index) => {
        if (Number.isFinite(Number(index))) setTimeout(() => addEcho(Number(index)), 0);
    });
    c.eventSource.on(c.eventTypes.USER_MESSAGE_RENDERED, (index) => {
        if (Number.isFinite(Number(index))) setTimeout(() => addEcho(Number(index)), 0);
    });
    c.eventSource.on(c.eventTypes.MESSAGE_UPDATED, (index) => {
        if (Number.isFinite(Number(index))) setTimeout(() => addEcho(Number(index)), 0);
    });
    c.eventSource.on(c.eventTypes.MESSAGE_EDITED, (index) => {
        if (Number.isFinite(Number(index))) {
            markTimelineDirty(Number(index), 'edited');
            setTimeout(() => addEcho(Number(index)), 0);
        }
    });
    c.eventSource.on(c.eventTypes.MESSAGE_SWIPED, (index) => {
        if (Number.isFinite(Number(index))) markTimelineDirty(Number(index), 'swiped');
    });
    c.eventSource.on(c.eventTypes.MESSAGE_DELETED, (index) => {
        if (Number.isFinite(Number(index))) markTimelineDirty(Number(index), 'deleted');
    });
    c.eventSource.on(c.eventTypes.GROUP_UPDATED, () => render());
    document.addEventListener('click', onDocumentClick);
    document.addEventListener('submit', onDocumentSubmit);
    window.addEventListener('resize', () => {
        if (!dom.hud) return;
        const sheld = document.getElementById('sheld');
        sheld?.style.setProperty('--wf-hud-height', `${dom.hud.offsetHeight}px`);
    });
}

function init() {
    if (booted) return;
    booted = true;
    console.log(LOG, 'booting');
    if (!ensureDom()) {
        console.warn(LOG, 'no #sheld; waiting for APP_READY');
        return;
    }
    loadSettings();
    bindEvents();
    onChatChanged();
    window.Wayfarer = {
        open: (tab = 'hero') => { view.tab = tab; view.dockOpen = true; render(); },
        close: () => { view.dockOpen = false; render(); },
        refresh: () => { loadState(); loadSettings(); render(); addAllEchoes(); },
        getState: () => structuredClone(state),
        getDebug: () => ({ view, state }),
        start: () => { view.tab = 'start'; view.dockOpen = true; render(); },
        adopt: startAdoption,
        export: exportState,
        import: importState,
        profiles,
    };
    console.log(LOG, 'ready');
}

jQuery(async () => {
    const c = ctx();
    c.eventSource.on(c.eventTypes.APP_READY, init);
    if (document.getElementById('sheld')) init();
});
