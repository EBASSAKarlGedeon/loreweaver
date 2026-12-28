import { transcriptStats } from './src/prompt.js';
import { createAssistant, DEFAULT_PROTOCOL, hideSignal } from './src/assisted.js';
import { addCondition, invalidateWorld, setFacts, turnOf, worldState } from './src/world.js';
import { changeWorld, renderWorld } from './src/ui/world.js';
// Saga — story memory for SillyTavern / Loreweaver.
// Browser-only: chat metadata for the current story, localStorage for
// explicitly promoted cross-chat records. No server endpoint is required.

import { ConnectionManagerRequestService } from '../shared.js';
import {
    CARD_KINDS, deleteArc, kindExists, kindLabel, normalizeCard, normalizeSettings, normalizeState,
} from './src/schema.js';
import {
    currentOwner, findCardOwner, handleMessageDeleted, loadChatState, loadVault, markMessageChanged,
    mergeVaultCards, promoteCard, saveChatState, saveVault, setArcArchived, updateVaultCard,
} from './src/store.js';
import { arcWindow, nextWindow, regenerateChapter, runArc, runExtraction } from './src/extract.js';
import { buildInjection, emptyInjection, povOptions } from './src/context.js';
import { downloadJson, escapeHtml, estimateTokens, nowIso, readFileAsText, safeInt, safeStr, truncate } from './src/util.js';
import { overlayHtml } from './src/ui/overlay.js';

const EXTENSION = 'saga';
const PROMPT_KEY = 'saga-memory';
const LOG = '[saga]';

let state = normalizeState(null);
let settings = normalizeSettings(null);
let injection = emptyInjection(settings);
let vaultCards = [];
let root = null;
let booted = false;
let runBusy = false;
let scanStop = false;
let autoTimer = null;
let autoChain = 0;
let abortController = null;
let gm = createAssistant();
let gmController;
let gmStatus = '';

function gmReady() {
    return settings.enabled && settings.assisted && settings.gmProfile && profiles().some(p => p.id === settings.gmProfile);
}

function clearGmPrompts() {
    const c = ctx();
    c.setExtensionPrompt?.('saga-protocol', '', 1, 1, false);
    c.setExtensionPrompt?.('saga-ruling', '', 1, 0, false);
}

function resetGm() {
    gmController?.abort();
    const c = ctx();
    const world = worldState(c.chatMetadata?.sagaGM);
    gm = createAssistant(world, () => {
        const current = ctx();
        if (gm.world !== world || current.chat !== c.chat || !current.chatMetadata) return;
        current.chatMetadata.sagaGM = world;
        current.saveMetadataDebounced?.();
    });
    gmStatus = '';
    clearGmPrompts();
}

async function beforeGeneration(_chat, _size, _abort, type = 'normal') {
    clearGmPrompts();
    if (!gmReady() || !['normal', 'regenerate', 'swipe', 'continue'].includes(type)) return;
    const c = ctx();
    const chat = c.chat;
    updatePrompt();
    if (settings.gmMode !== 'silent') {
        const protocol = settings.gmProtocol || DEFAULT_PROTOCOL;
        c.setExtensionPrompt('saga-protocol', protocol + '\nLeave uncertain player actions unresolved when adjudication is required.', 1, 1, false);
    }
    if (type === 'continue') return;
    gmStatus = '';
    const controller = new AbortController();
    gmController = controller;
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
        const ruling = await gm.resolve(chat, injection.text, messages => {
            gmStatus = 'Requesting a ruling…';
            renderSettings();
            return transport(settings.gmProfile, messages, 900, { signal: controller.signal });
        }, settings.gmLimit, {
            signal: controller.signal, cooldown: settings.gmCooldown,
            triggers: settings.gmMode === 'automatic' ? settings.gmTriggers : '',
            progression: settings.gmMode !== 'silent' && settings.gmProgression,
        });
        if (controller.signal.aborted || ctx().chat !== chat || !gmReady()) return;
        if (ruling) {
            c.setExtensionPrompt('saga-ruling', 'Game Master ruling for this turn:\n' + ruling, 1, 0, false);
        }
        gmStatus = gm.status();
    } catch (error) {
        if (ctx().chat === chat && gmController === controller) {
            gmStatus = 'Continuing without a ruling. ' + truncate(errorText(error), 160);
            globalThis.toastr?.warning?.(escapeHtml(gmStatus), 'Saga');
        }
    } finally {
        clearTimeout(timer);
        if (gmController === controller) gmController = null;
        renderSettings();
    }
}
const view = {
    open: false,
    tab: 'memories',
    query: '',
    kind: 'all',
    filter: 'all',
    editing: null,
    arcEditing: null,
    editingKind: null,
    archivedOpen: false,
    deletedOpen: false,
    regenerating: null,
    busy: false,
    scanning: false,
    status: '',
    pov: 'auto',
    povNames: [],
};

function ctx() {
    return globalThis.SillyTavern?.getContext?.() || {};
}

function errorText(error) {
    return safeStr(error?.cause?.message) || safeStr(error?.message) || String(error || 'Unknown error');
}

function profiles() {
    try {
        return ConnectionManagerRequestService.getSupportedProfiles();
    } catch (error) {
        console.warn(LOG, 'connection manager unavailable', error);
        return [];
    }
}

function profileId() {
    const list = profiles();
    if (settings.profileId && list.some(profile => profile.id === settings.profileId)) return settings.profileId;
    const active = ctx().extensionSettings?.connectionManager?.selectedProfile;
    if (active && list.some(profile => profile.id === active)) return active;
    return list[0]?.id || '';
}

function profileLabel() {
    const id = profileId();
    const profile = profiles().find(item => item.id === id);
    if (!profile) return 'no supported profile';
    return profile.name ? `${profile.name} · ${profile.model || profile.api || ''}` : (profile.model || profile.api || id);
}

function loadSettings() {
    const c = ctx();
    settings = normalizeSettings(c.extensionSettings?.[EXTENSION]);
    if (c.extensionSettings) c.extensionSettings[EXTENSION] = settings;
    if (!view.pov || view.pov === 'auto' || view.pov === 'public') view.pov = settings.pov;
}

function persistSettings() {
    const c = ctx();
    if (c.extensionSettings) c.extensionSettings[EXTENSION] = settings;
    c.saveSettingsDebounced?.();
}

function saveState() {
    saveChatState(ctx(), state);
}

function refreshVault() {
    const c = ctx();
    const owner = currentOwner(c);
    vaultCards = settings.crossChat && owner ? loadVault(c, owner.scope).cards : [];
}

function loadChat() {
    const c = ctx();
    state = loadChatState(c);
    refreshVault();
    view.pov = settings.pov;
    view.povNames = povOptions(c);
    view.editing = null;
    view.arcEditing = null;
    view.editingKind = null;
    view.archivedOpen = false;
    view.deletedOpen = false;
    view.regenerating = null;
    view.query = '';
    view.kind = 'all';
    view.filter = 'all';
    view.scanReport = [];
    view.status = '';
    updatePrompt();
    renderSettings();
    renderOverlay();
}

function effectiveSettings() {
    return { ...settings, pov: view.pov || settings.pov };
}

function updatePrompt() {
    const c = ctx();
    try {
        if (!settings.enabled) {
            injection = emptyInjection(settings);
            c.setExtensionPrompt?.(PROMPT_KEY, '', 1, settings.depth, false);
            return;
        }
        injection = buildInjection({ context: c, state, settings: effectiveSettings(), vaultCards });
        c.setExtensionPrompt?.(PROMPT_KEY, injection.text, 1, settings.depth, false);
    } catch (error) {
        console.warn(LOG, 'could not build context', error);
        state.lastError = errorText(error);
        injection = emptyInjection(settings);
    }
}

async function transport(id, messages, maxTokens, { signal } = {}) {
    let override = {};
    try {
        const profile = ConnectionManagerRequestService.getProfile(id);
        if (/nemotron|reason/i.test(String(profile?.model || ''))) override = { reasoning_effort: 'none' };
    } catch {
        // The request itself will report a missing profile clearly.
    }
    try {
        return await ConnectionManagerRequestService.sendRequest(id, messages, maxTokens, {
            stream: false,
            extractData: false,
            includePreset: false,
            includeInstruct: false,
            signal,
        }, override);
    } catch (error) {
        throw new Error(errorText(error), { cause: error });
    }
}

function pendingCount() {
    const c = ctx();
    const length = Array.isArray(c.chat) ? c.chat.length : 0;
    const end = length - 1 - Math.max(0, settings.recentTurns);
    return Math.max(0, end - Math.max(-1, state.lastExtractedIndex));
}

async function processWindow(win, deferChapter = false) {
    const c = ctx();
    const id = profileId();
    if (!id) throw new Error('No supported connection profile. Choose one in Saga settings.');
    const chatRef = c.chat;
    const result = await runExtraction({
        transport,
        profileId: id,
        context: c,
        state,
        settings,
        from: win.from,
        to: win.to,
        signal: abortController?.signal,
    });
    if (ctx().chat !== chatRef) return { switched: true, added: 0, warnings: [] };
    state = result.state;
    if (result.worldUpdates && settings.assisted && settings.gmExtract) {
        setFacts(gm.world, result.worldUpdates.facts, win.to);
        for (const candidate of result.worldUpdates.conditions) {
            if (addCondition(gm.world, candidate, turnOf(c.chat), win.to)) gm.world.conditions.at(-1).pending = true;
        }
        gm.save();
    }
    saveState();
    let arcError = '';
    const arcWin = !deferChapter && arcWindow(state, c, settings);
    if (arcWin) {
        try {
            const arcResult = await runArc({
                transport,
                profileId: id,
                context: c,
                state,
                from: arcWin.from,
                to: arcWin.to,
                signal: abortController?.signal,
                disabledKinds: settings.disabledKinds,
            });
            if (ctx().chat === chatRef) {
                state = arcResult.state;
                saveState();
            }
        } catch (error) {
            if (error?.name !== 'AbortError') arcError = errorText(error);
            console.warn(LOG, 'chapter rollup failed', error);
        }
    }
    updatePrompt();
    renderSettings();
    renderOverlay();
    return {
        switched: false,
        added: result.cards?.length || 0,
        merged: result.merged?.length || 0,
        droppedKinds: result.droppedKinds || [],
        warnings: result.warnings || [],
        arcError,
    };
}

function notify(message, kind = 'info') {
    view.status = message;
    const toast = globalThis.toastr?.[kind];
    if (typeof toast === 'function') toast(message, 'Saga');
    renderOverlay();
    renderSettings();
}

async function processNext({ manual = false } = {}) {
    if (runBusy) return { ok: false, busy: true };
    const win = nextWindow(ctx(), state, settings);
    if (!win) {
        if (manual) notify('No new messages to read.');
        return { ok: false, empty: true };
    }
    runBusy = true;
    view.busy = true;
    view.scanning = false;
    abortController = new AbortController();
    view.status = 'Reading messages…';
    renderOverlay();
    renderSettings();
    try {
        const result = await processWindow(win);
        if (result.switched) return { ok: false, switched: true };
        const bits = [];
        if (result.added) bits.push(`${result.added} new`);
        if (result.merged) bits.push(`${result.merged} merged`);
        if (result.droppedKinds?.length) bits.push(`${result.droppedKinds.join(', ')} ignored (kind off)`);
        if (!bits.length) bits.push('nothing durable');
        view.status = `Read ${win.to - win.from + 1} messages: ${bits.join(', ')}.`;
        if (result.arcError) view.status += ` Chapter rollup failed: ${truncate(result.arcError, 160)}`;
        if (manual && result.warnings.length) view.status += ` ${result.warnings.length} warning${result.warnings.length === 1 ? '' : 's'}.`;
        return { ok: true, ...result };
    } catch (error) {
        if (error?.name === 'AbortError' || abortController?.signal.aborted) {
            view.status = 'Stopped.';
            return { ok: false, aborted: true };
        }
        state.lastError = errorText(error);
        saveState();
        notify(`Could not read the chat: ${truncate(state.lastError, 180)}`, 'error');
        return { ok: false, error: state.lastError };
    } finally {
        runBusy = false;
        view.busy = false;
        abortController = null;
        renderOverlay();
        renderSettings();
    }
}

function scheduleAuto(delay = 1300) {
    clearTimeout(autoTimer);
    autoTimer = setTimeout(async () => {
        if (!settings.enabled || !settings.auto || runBusy) return;
        if (pendingCount() < Math.max(2, settings.autoEvery)) return;
        if (autoChain >= 4) return;
        autoChain += 1;
        const result = await processNext();
        if (result.ok && pendingCount() >= settings.autoEvery && autoChain < 4) scheduleAuto(700);
    }, delay);
}

async function scanAll() {
    if (runBusy) return;
    const c = ctx();
    const chatRef = c.chat;
    runBusy = true;
    view.busy = true;
    view.scanning = true;
    scanStop = false;
    abortController = new AbortController();
    view.status = 'Scanning the chat…';
    renderOverlay();
    renderSettings();
    const report = view.scanReport = [];
    let batches = 0;
    let activity = '';
    let limited = false;
    const tail = Math.min(chatRef.length, settings.recentTurns);
    report.push(`Excluded ${tail} recent messages.`);
    try {
        while (!scanStop && ctx().chat === chatRef) {
            // Retry a pending chapter before reading more, even if extraction is complete.
            const arc = arcWindow(state, c, settings);
            const win = arc || nextWindow(c, state, settings);
            if (!win) break;
            if (!arc && batches >= 200) {
                limited = true;
                break;
            }
            activity = `${arc ? 'Chapter' : 'Messages'} ${win.from + 1}–${win.to + 1}`;
            view.status = activity;
            renderOverlay();
            renderSettings();
            if (arc) {
                const id = profileId();
                if (!id) throw new Error('Choose a connection profile in Saga settings.');
                const result = await runArc({
                    transport, profileId: id, context: c, state, ...arc,
                    signal: abortController.signal, disabledKinds: settings.disabledKinds,
                });
                if (ctx().chat !== chatRef) return;
                state = { ...result.state, lastError: '' };
                saveState();
                updatePrompt();
                report.push(`${activity} saved.`);
            } else {
                const { skipped, truncated } = transcriptStats(chatRef, win.from, win.to);
                activity += ` (${skipped} skipped, ${truncated} truncated)`;
                const result = await processWindow(win, true);
                if (result.switched) return;
                batches++;
                report.push(`${activity} · ${result.added} new, ${result.merged} merged`);
                for (const warning of result.warnings) report.push(`Warning: ${warning}`);
                if (result.droppedKinds.length) report.push(`Disabled types: ${result.droppedKinds.join(', ')}`);
            }
            await new Promise(resolve => setTimeout(resolve, 120));
        }
        if (ctx().chat !== chatRef) return;
        view.status = `${scanStop || limited ? 'Stopped after' : 'Scanned'} ${batches} batches.${limited ? ' Batch limit reached.' : ''}`;
    } catch (error) {
        if (ctx().chat !== chatRef) return;
        if (error?.name === 'AbortError' || abortController?.signal.aborted) {
            view.status = `Stopped after ${batches} batches.`;
        } else {
            state.lastError = `${activity} failed: ${errorText(error)}`;
            saveState();
            view.status = truncate(state.lastError, 160);
        }
        report.push(view.status);
    } finally {
        runBusy = false;
        view.busy = false;
        view.scanning = false;
        abortController = null;
        scanStop = false;
        renderOverlay();
        renderSettings();
    }
}

function stopRun() {
    scanStop = true;
    abortController?.abort();
    view.status = 'Stopping…';
    renderOverlay();
}

function exportState() {
    const c = ctx();
    const owner = currentOwner(c);
    const payload = {
        app: 'saga',
        version: 1,
        exportedAt: nowIso(),
        chat: safeStr(c.chatId) || 'chat',
        owner,
        state,
        world: gm.world,
        vault: settings.crossChat && owner ? loadVault(c, owner.scope) : null,
    };
    const name = (safeStr(c.chatId) || 'saga').replace(/[^a-z0-9._-]+/gi, '-').slice(0, 60);
    downloadJson(`saga-${name}.json`, payload);
    notify('Exported Saga data.');
}

function importData(parsed) {
    const incoming = normalizeState(parsed?.state || parsed);
    const restored = worldState(parsed?.world);
    if (!incoming.cards.length && !incoming.arcs.length && !restored.rulings.length && !restored.facts.length && !restored.conditions.length) throw new Error('The file has no Saga memories.');
    for (const key of ['rulings', 'facts', 'conditions']) {
        const dest = gm.world[key];
        for (const item of restored[key]) {
            if (dest.some(x => x.id === item.id || (key === 'facts' && x.key === item.key))) continue;
            if (key === 'conditions' && !item.closed) item.pending = true;
            dest.push(item);
        }
    }
    gm.save();
    state.cards = mergeVaultCards(state.cards, incoming.cards);
    const byId = new Map(state.arcs.map(arc => [arc.id, arc]));
    for (const arc of incoming.arcs) {
        const existing = byId.get(arc.id);
        if (!existing || String(arc.updatedAt) > String(existing.updatedAt)) byId.set(arc.id, arc);
    }
    state.arcs = [...byId.values()];
    state.lastExtractedIndex = Math.max(state.lastExtractedIndex, incoming.lastExtractedIndex);
    state.lastArcIndex = Math.max(state.lastArcIndex, incoming.lastArcIndex);
    saveState();
    updatePrompt();
    renderOverlay();
    renderSettings();
    notify(`Imported ${incoming.cards.length} memories and ${incoming.arcs.length} chapters.`, 'success');
}

async function importFile(file) {
    try {
        const text = await readFileAsText(file);
        importData(JSON.parse(text));
    } catch (error) {
        notify(`Import failed: ${truncate(errorText(error), 160)}`, 'error');
    }
}

function ensureRoot() {
    if (root) return root;
    root = document.createElement('div');
    root.id = 'saga-root';
    root.hidden = true;
    document.body.append(root);
    root.addEventListener('click', onRootClick);
    root.addEventListener('change', onRootChange);
    root.addEventListener('input', onRootInput);
    root.addEventListener('submit', onRootSubmit);
    return root;
}

function renderOverlay() {
    const el = ensureRoot();
    if (!view.open) {
        el.hidden = true;
        return;
    }
    const previousBody = el.querySelector('.saga-body');
    const scrollTop = previousBody?.scrollTop || 0;
    const previousChips = el.querySelector('.saga-kind-chips');
    const chipsLeft = previousChips?.scrollLeft || 0;
    const active = document.activeElement;
    const activeId = active && el.contains(active) ? active.id : '';
    let selectionStart = null;
    let selectionEnd = null;
    try {
        if (activeId && typeof active.selectionStart === 'number') {
            selectionStart = active.selectionStart;
            selectionEnd = active.selectionEnd;
        }
    } catch {
        // Some input types do not expose a selection.
    }
    el.hidden = false;
    el.innerHTML = overlayHtml({
        state,
        view,
        injection,
        settings,
        owner: currentOwner(ctx()),
        profileLabel: profileLabel(),
    });
    const body = el.querySelector('.saga-body');
    if (body) body.scrollTop = scrollTop;
    const chips = el.querySelector('.saga-kind-chips');
    if (chips) chips.scrollLeft = chipsLeft;
    if (activeId) {
        const next = el.querySelector(`#${activeId}`);
        if (next) {
            next.focus({ preventScroll: true });
            if (selectionStart !== null && typeof next.setSelectionRange === 'function') {
                try { next.setSelectionRange(selectionStart, selectionEnd); } catch { /* not a text input */ }
            }
        }
    } else if (view.editing) {
        el.querySelector('.saga-editor input[name=title]')?.focus({ preventScroll: true });
    } else if (view.arcEditing) {
        el.querySelector("form[data-saga-form='arc'] input[name=title]")?.focus({ preventScroll: true });
    } else if (view.editingKind) {
        el.querySelector('.saga-kind-manager input[name=enabled]')?.focus({ preventScroll: true });
    }
}

function renderSettings() {
    const panel = document.getElementById('saga-settings');
    if (!panel) return;
    const list = profiles();
    const profileSelect = panel.querySelector('#saga-set-profile');
    if (profileSelect) {
        const options = ['<option value=\'\'>Follow active profile</option>']
            .concat(list.map(profile => `<option value='${escapeHtml(profile.id)}'>${escapeHtml(profile.name || profile.model || profile.id)}</option>`));
        if (settings.profileId && !list.some(profile => profile.id === settings.profileId)) {
            options.push(`<option value='${escapeHtml(settings.profileId)}'>Unavailable: ${escapeHtml(settings.profileId)}</option>`);
        }
        profileSelect.innerHTML = options.join('');
        profileSelect.value = settings.profileId;
    }
    renderKindSettings(panel);
    const gmSelect = panel.querySelector('#saga-gm-profile');
    if (gmSelect) {
        gmSelect.replaceChildren(new Option('Select a profile', ''), ...list.map(p => new Option(p.name || p.model || p.id, p.id)));
        gmSelect.value = settings.gmProfile;
        const issue = gm.peek(ctx().chat?.at(-1));
        panel.querySelector('#saga-gm-status').textContent = !settings.assisted || !settings.enabled ? 'Paused'
            : !gmReady() ? 'Choose an available profile to activate.'
                : issue ? 'Pending · ' + issue : gmStatus || 'Ready for narrator requests.';
        panel.querySelector('#saga-gm-dismiss').hidden = !issue;
        renderWorld(panel, gm.world, ctx().chat || []);
    }
    const values = {
        'saga-gm-protocol': settings.gmProtocol || DEFAULT_PROTOCOL,
        'saga-gm-limit': settings.gmLimit,
        'saga-gm-cooldown': settings.gmCooldown,
        'saga-gm-mode': settings.gmMode,
        'saga-gm-triggers': settings.gmTriggers,
        'saga-set-auto-every': settings.autoEvery,
        'saga-set-arc-every': settings.arcEvery,
        'saga-set-batch': settings.batchSize,
        'saga-set-recent': settings.recentTurns,
        'saga-set-budget': settings.maxInjectTokens,
        'saga-set-arc-pct': settings.arcBudgetPct,
        'saga-set-cards': settings.maxCards,
        'saga-set-min-importance': settings.minImportance,
        'saga-set-depth': settings.depth,
    };
    for (const [id, value] of Object.entries(values)) {
        const field = panel.querySelector(`#${id}`);
        if (field && document.activeElement !== field) field.value = String(value);
    }
    const checks = {
        'saga-gm-enabled': settings.assisted,
        'saga-gm-extract': settings.gmExtract,
        'saga-gm-progression': settings.gmProgression,
        'saga-set-enabled': settings.enabled,
        'saga-set-auto': settings.auto,
        'saga-set-approve': settings.autoApprove,
        'saga-set-cross': settings.crossChat,
    };
    for (const [id, value] of Object.entries(checks)) {
        const field = panel.querySelector(`#${id}`);
        if (field) field.checked = value;
    }
    const povSelect = panel.querySelector('#saga-set-pov');
    if (povSelect) {
        const names = povOptions(ctx());
        const options = ['<option value=\'auto\'>Current speaker (auto)</option>', '<option value=\'public\'>Public only</option>']
            .concat(names.map(name => `<option value='${escapeHtml(name)}'>${escapeHtml(name)}</option>`));
        if (settings.pov !== 'auto' && settings.pov !== 'public' && !names.includes(settings.pov)) {
            options.push(`<option value='${escapeHtml(settings.pov)}'>${escapeHtml(settings.pov)}</option>`);
        }
        povSelect.innerHTML = options.join('');
        povSelect.value = settings.pov;
    }
    const status = panel.querySelector('#saga-set-status');
    if (status) {
        if (state.lastError) status.textContent = `Last error: ${truncate(state.lastError, 220)}`;
        else if (view.status) status.textContent = view.status;
        else status.textContent = `${state.cards.filter(card => !card.archived).length} memories · ${state.arcs.filter(arc => !arc.archived && !arc.deleted).length} chapters · ${pendingCount()} messages pending`;
    }
    const report = panel.querySelector('#saga-scan-report');
    if (report) {
        report.hidden = !view.scanReport?.length;
        report.querySelector('pre').textContent = view.scanReport?.join('\n') || '';
    }
    const scanButton = panel.querySelector('#saga-set-scan');
    if (scanButton) {
        scanButton.textContent = view.busy ? 'Stop' : 'Scan new';
        scanButton.disabled = false;
    }
    const scanAllButton = panel.querySelector('#saga-set-scan-all');
    if (scanAllButton) scanAllButton.disabled = view.busy;
}

function renderKindSettings(panel) {
    const list = panel.querySelector('#saga-set-kinds');
    if (!list) return;
    const off = new Set(settings.disabledKinds || []);
    list.innerHTML = CARD_KINDS.map(kind => `<label class='saga-setkind${off.has(kind) ? ' is-off' : ''}'>`
        + `<input type='checkbox' data-kind='${kind}'${off.has(kind) ? '' : ' checked'} aria-label='${escapeHtml(kind)} memories'> `
        + `<span>${escapeHtml(kindLabel(kind))}</span></label>`).join('');
}

const SETTING_IDS = {
    'saga-set-enabled': 'enabled',
    'saga-gm-enabled': 'assisted',
    'saga-gm-profile': 'gmProfile',
    'saga-gm-protocol': 'gmProtocol',
    'saga-gm-limit': 'gmLimit',
    'saga-gm-cooldown': 'gmCooldown',
    'saga-gm-mode': 'gmMode',
    'saga-gm-triggers': 'gmTriggers',
    'saga-gm-extract': 'gmExtract',
    'saga-gm-progression': 'gmProgression',
    'saga-set-auto': 'auto',
    'saga-set-profile': 'profileId',
    'saga-set-auto-every': 'autoEvery',
    'saga-set-arc-every': 'arcEvery',
    'saga-set-batch': 'batchSize',
    'saga-set-recent': 'recentTurns',
    'saga-set-budget': 'maxInjectTokens',
    'saga-set-arc-pct': 'arcBudgetPct',
    'saga-set-cards': 'maxCards',
    'saga-set-min-importance': 'minImportance',
    'saga-set-depth': 'depth',
    'saga-set-approve': 'autoApprove',
    'saga-set-cross': 'crossChat',
    'saga-set-pov': 'pov',
};

function setSetting(key, value) {
    if (['enabled', 'assisted', 'gmProfile', 'gmMode'].includes(key)) resetGm();
    settings = normalizeSettings({ ...settings, [key]: value });
    if (key === 'pov') view.pov = settings.pov;
    persistSettings();
    if (key === 'crossChat') refreshVault();
    updatePrompt();
    renderSettings();
    renderOverlay();
}

function bindSettings() {
    const panel = document.getElementById('saga-settings');
    if (!panel || panel.dataset.bound === '1') return;
    panel.dataset.bound = '1';
    panel.addEventListener('change', event => {
        const key = SETTING_IDS[event.target.id];
        if (!key) return;
        const value = event.target.type === 'checkbox' ? event.target.checked
            : event.target.type === 'number' ? Number(event.target.value)
                : event.target.value;
        setSetting(key, value);
    });
    panel.addEventListener('input', event => {
        const field = event.target.closest('.saga-setkind input[data-kind]');
        if (!field) return;
        setKindEnabled(field.dataset.kind, field.checked);
        field.checked = isKindActive(field.dataset.kind);
        field.parentElement?.classList.toggle('is-off', !field.checked);
    });
    panel.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (!button) return;
        if (button.id === 'saga-world-add' || button.dataset.worldId) {
            const error = changeWorld(panel, button, gm, ctx().chat || []);
            if (error) globalThis.toastr?.warning?.(error, 'Saga');
            renderSettings();
        } else if (button.id === 'saga-gm-reset') {
            setSetting('gmProtocol', '');
        } else if (button.id === 'saga-gm-dismiss') {
            gm.dismiss(ctx().chat.at(-1));
            gmStatus = 'Request dismissed.';
            renderSettings();
        } else if (button.id === 'saga-set-scan') {
            if (runBusy) stopRun(); else processNext({ manual: true });
        } else if (button.id === 'saga-set-scan-all') {
            scanAll();
        } else if (button.id === 'saga-set-rebuild') {
            rebuildState();
        } else if (button.id === 'saga-set-export') {
            exportState();
        } else if (button.id === 'saga-set-import') {
            panel.querySelector('#saga-set-file')?.click();
        } else if (button.id === 'saga-set-clear') {
            clearState();
        } else if (button.id === 'saga-set-kinds-open') {
            view.open = true;
            view.tab = 'memories';
            view.editing = null;
            view.arcEditing = null;
            view.editingKind = 'all';
            renderOverlay();
        }
    });
    panel.querySelector('#saga-set-file')?.addEventListener('change', event => {
        const file = event.target.files?.[0];
        if (file) importFile(file);
        event.target.value = '';
    });
}

function mountSettings() {
    if (document.getElementById('saga-settings')) {
        renderSettings();
        return;
    }
    const container = document.getElementById('extensions_settings2');
    if (!container) return;
    fetch(new URL('./settings.html', import.meta.url))
        .then(response => {
            if (!response.ok) throw new Error(`settings.html: ${response.status}`);
            return response.text();
        })
        .then(html => {
            if (document.getElementById('saga-settings')) return;
            container.insertAdjacentHTML('beforeend', html);
            bindSettings();
            renderSettings();
        })
        .catch(error => console.warn(LOG, 'could not mount settings', error));
}

function openExtensionSettings() {
    document.getElementById('extensions-settings-button')?.click();
    setTimeout(() => document.getElementById('saga-settings')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 200);
}

function ensureLauncher() {
    if (document.getElementById('saga-launcher')) return true;
    const holder = document.getElementById('rightNavHolder');
    if (!holder) return false;
    const button = document.createElement('div');
    button.id = 'saga-launcher';
    button.className = 'drawer';
    button.title = 'Saga — story memory';
    button.setAttribute('role', 'button');
    button.setAttribute('tabindex', '0');
    button.setAttribute('aria-label', 'Open Saga story memory');
    const toggle = document.createElement('div');
    toggle.className = 'drawer-toggle';
    const icon = document.createElement('div');
    icon.className = 'drawer-icon fa-solid fa-book-open fa-fw closedIcon';
    icon.title = 'Open Saga story memory';
    toggle.append(icon);
    button.append(toggle);
    button.addEventListener('click', () => { view.open = true; view.tab = 'memories'; renderOverlay(); });
    button.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            view.open = true;
            view.tab = 'memories';
            renderOverlay();
        }
    });
    holder.insertAdjacentElement('afterend', button);
    return true;
}

function jumpToMessage(index) {
    const number = Number(index);
    if (!Number.isFinite(number)) return;
    view.open = false;
    renderOverlay();
    setTimeout(() => {
        const message = document.querySelector(`#chat .mes[mesid='${number}']`);
        if (!message) {
            notify(`Message ${number + 1} is not loaded in the chat.`, 'warning');
            return;
        }
        message.scrollIntoView({ behavior: 'smooth', block: 'center' });
        message.classList.add('saga-highlight');
        setTimeout(() => message.classList.remove('saga-highlight'), 1800);
    }, 30);
}

function cardById(id) {
    return state.cards.find(card => card.id === id) || null;
}

function saveEditor(form) {
    const data = new FormData(form);
    const id = view.editing;
    const title = safeStr(data.get('title'));
    const text = safeStr(data.get('text'));
    if (!title || !text) return;
    const kind = safeStr(data.get('kind')) || 'event';
    if (!kindExists(kind)) return;
    if (!isKindActive(kind)) {
        notify(`${kind} memories are turned off. Turn the kind back on in Memory kinds first.`, 'warning');
        return;
    }
    const audience = kind === 'secret' || kind === 'knowledge' ? 'private' : (safeStr(data.get('audience')) === 'private' ? 'private' : 'public');
    const shared = {
        title,
        text,
        kind,
        status: safeStr(data.get('status')) || 'active',
        audience,
        importance: Number(data.get('importance')) || 2,
        expiration: safeStr(data.get('expiration')),
        knowers: splitNames(data.get('knowers')),
        secretsFrom: splitNames(data.get('secretsFrom')),
        keywords: splitNames(data.get('keywords')),
        pinned: data.get('pinned') === 'on',
        updatedAt: nowIso(),
    };
    if (id === 'new') {
        const card = normalizeCard({
            ...shared,
            source: 'manual',
            confidence: 1,
            review: 'edited',
            evidence: [],
            status: shared.status || 'active',
        });
        state.cards.push(card);
    } else {
        const card = cardById(id);
        if (!card) return;
        const status = shared.status || 'active';
        if (status === 'active' && card.supersededBy) {
            const replacement = cardById(card.supersededBy);
            if (replacement) replacement.supersedes = replacement.supersedes.filter(other => other !== card.id);
            card.supersededBy = '';
        }
        Object.assign(card, shared, {
            stale: false,
            review: 'edited',
            status,
        });
        const owner = currentOwner(ctx());
        if (owner && findCardOwner(state, vaultCards, id).where === 'vault') {
            const mirrored = updateVaultCard(ctx(), owner.scope, id, shared);
            if (!mirrored.ok) notify(mirrored.error, 'warning');
        }
    }
    view.editing = null;
    saveState();
    updatePrompt();
    renderOverlay();
    renderSettings();
    notify('Memory saved.', 'success');
}

function isKindActive(kind) {
    return !(settings.disabledKinds || []).includes(kind);
}

function splitNames(value) {
    return safeStr(value).split(',').map(item => item.trim()).filter(Boolean);
}

function editArc(id) {
    const arc = state.arcs.find(item => item.id === id);
    if (!arc || arc.deleted) return;
    view.editing = null;
    view.arcEditing = id;
    renderOverlay();
}

function saveArc(form) {
    const arc = state.arcs.find(item => item.id === form.dataset.id);
    if (!arc) return;
    const data = new FormData(form);
    const title = safeStr(data.get('title'));
    const text = safeStr(data.get('text'));
    if (!title || !text) return;
    arc.title = title;
    arc.text = text;
    arc.tokens = estimateTokens(text);
    arc.review = 'edited';
    arc.stale = false;
    arc.updatedAt = nowIso();
    view.arcEditing = null;
    saveState();
    updatePrompt();
    renderOverlay();
    renderSettings();
    notify('Chapter saved.', 'success');
}

function removeArc(id, { confirmText } = {}) {
    const arc = state.arcs.find(item => item.id === id);
    if (!arc || arc.deleted) return;
    const label = arc.title || 'this chapter';
    if (!globalThis.confirm?.(confirmText || `Delete "${label}"? Its recap stops being recalled. You can regenerate the range from Deleted chapters.`)) return;
    const result = deleteArc(state, id);
    if (!result.ok) {
        notify(result.error, 'warning');
        return;
    }
    view.arcEditing = null;
    view.deletedOpen = true;
    saveState();
    updatePrompt();
    renderOverlay();
    renderSettings();
    notify('Chapter deleted. Regenerate it from Deleted chapters.', 'success');
}

// Rebuilds a deleted chapter over its own range. The LLM call can fail or be
// aborted; nothing is written to the tombstone until a recap comes back.
async function regenerateChapterArc(id) {
    const arc = state.arcs.find(item => item.id === id);
    if (!arc || !arc.deleted) return;
    if (runBusy) {
        notify('Saga is already reading messages.', 'warning');
        return;
    }
    if (!profileId()) {
        notify('No supported connection profile. Choose one in Saga settings.', 'warning');
        return;
    }
    runBusy = true;
    view.regenerating = id;
    view.busy = true;
    view.status = `Regenerating chapter ${formatChapterRange(arc)}…`;
    renderOverlay();
    renderSettings();
    abortController = new AbortController();
    try {
        const result = await regenerateChapter({
            transport,
            profileId: profileId(),
            context: ctx(),
            state,
            id,
            signal: abortController.signal,
            disabledKinds: settings.disabledKinds,
        });
        if (!result.ok) {
            notify(result.error || 'The chapter could not be regenerated.', 'warning');
            return;
        }
        state = result.state;
        saveState();
        updatePrompt();
        notify('Chapter regenerated.', 'success');
    } catch (error) {
        if (error?.name !== 'AbortError') {
            notify(`Chapter not regenerated: ${errorText(error)}`, 'warning');
            console.warn(LOG, 'chapter regeneration failed', error);
        }
    } finally {
        runBusy = false;
        view.regenerating = null;
        view.busy = false;
        abortController = null;
        renderOverlay();
        renderSettings();
    }
}

function formatChapterRange(arc) {
    const from = safeInt(arc?.from, 0) + 1;
    const to = safeInt(arc?.to, from - 1) + 1;
    return from === to ? `message ${from}` : `messages ${from}–${to}`;
}

function setArcArchive(id, archived) {
    const result = setArcArchived(state, id, archived);
    if (!result.ok) {
        notify(result.error, 'warning');
        return;
    }
    if (archived) view.archivedOpen = true;
    saveState();
    updatePrompt();
    renderOverlay();
    renderSettings();
}

function setKindEnabled(kind, enabled) {
    if (!kindExists(kind)) return;
    const disabled = new Set(settings.disabledKinds || []);
    if (enabled) disabled.delete(kind); else disabled.add(kind);
    if (disabled.size === new Set(CARD_KINDS).size) {
        // Disabling every kind would silently stop Saga from working at all.
        notify('At least one memory kind has to stay on.', 'warning');
        renderOverlay();
        return;
    }
    settings = normalizeSettings({ ...settings, disabledKinds: [...disabled] });
    if (!enabled && view.kind === kind) view.kind = 'all';
    persistSettings();
    updatePrompt();
    renderOverlay();
}

function countKindCards(kind) {
    const chat = state.cards.filter(card => card.kind === kind).length;
    const owner = currentOwner(ctx());
    const vault = settings.crossChat && owner ? loadVault(ctx(), owner.scope).cards.filter(card => card.kind === kind).length : 0;
    return { chat, vault, total: chat + vault };
}

function deleteKind(kind) {
    if (!kindExists(kind)) return;
    const counts = countKindCards(kind);
    if (!counts.total) {
        notify(`No ${kind} memories to delete. Turn the kind off instead.`, 'warning');
        return;
    }
    const scope = counts.vault ? ' in this chat and the cross-chat vault' : ' in this chat';
    if (!globalThis.confirm?.(`Delete all ${counts.total} ${kind} memor${counts.total === 1 ? 'y' : 'ies'}${scope}? The kind is turned off so it is not recreated.`)) return;
    state.cards = state.cards.filter(card => card.kind !== kind);
    const owner = currentOwner(ctx());
    if (counts.vault && owner) {
        const vault = loadVault(ctx(), owner.scope);
        saveVault(ctx(), { ...vault, cards: vault.cards.filter(card => card.kind !== kind) }, owner.scope);
        refreshVault();
    }
    if (view.kind === kind) view.kind = 'all';
    const disabled = new Set(settings.disabledKinds || []);
    disabled.add(kind);
    if (disabled.size === new Set(CARD_KINDS).size) disabled.delete(kind);
    settings = normalizeSettings({ ...settings, disabledKinds: [...disabled] });
    persistSettings();
    saveState();
    updatePrompt();
    renderOverlay();
    renderSettings();
    notify(`Deleted ${counts.total} ${kind} memor${counts.total === 1 ? 'y' : 'ies'} and turned the kind off.`, 'success');
}

function deleteCard(id) {
    const card = cardById(id);
    if (!card) return;
    if (!globalThis.confirm?.(`Delete "${card.title}"? This cannot be undone.`)) return;
    const owner = currentOwner(ctx());
    state.cards = state.cards.filter(item => item.id !== id);
    if (owner) {
        const vault = loadVault(ctx(), owner.scope);
        if (vault.cards.some(item => item.id === id)) {
            saveVault(ctx(), { ...vault, cards: vault.cards.filter(item => item.id !== id) }, owner.scope);
            refreshVault();
        }
    }
    view.editing = null;
    saveState();
    updatePrompt();
    renderOverlay();
    renderSettings();
    notify('Memory deleted.', 'success');
}

function setCardArchive(id, archived) {
    const card = cardById(id);
    if (!card) return;
    card.archived = archived === true;
    card.updatedAt = nowIso();
    if (archived) view.editing = null;
    saveState();
    updatePrompt();
    renderOverlay();
    renderSettings();
}

function clearState() {
    if (!globalThis.confirm?.('Clear all Saga memories and chapters for this chat? Export first if you want a backup.')) return;
    state = normalizeState({});
    saveState();
    updatePrompt();
    renderOverlay();
    renderSettings();
    notify('Saga cleared for this chat.', 'success');
}

function rebuildState() {
    if (runBusy) return;
    if (!globalThis.confirm?.('Rebuild this chat from scratch? Existing Saga memories and chapters will be replaced.')) return;
    state = normalizeState({});
    saveState();
    updatePrompt();
    renderOverlay();
    renderSettings();
    scanAll();
}

function onRootClick(event) {
    const target = event.target;
    const tab = target.closest('[data-tab]');
    if (tab) {
        view.tab = tab.dataset.tab;
        view.editing = null;
        view.arcEditing = null;
        view.editingKind = null;
        renderOverlay();
        return;
    }
    const kindChip = target.closest('.saga-kind-chip[data-kind]');
    if (kindChip) {
        if (kindChip.getAttribute('aria-disabled') === 'true') {
            view.editingKind = 'all';
            notify('That kind is turned off. Turn it back on to see its memories.', 'warning');
            return;
        }
        view.kind = kindChip.dataset.kind;
        renderOverlay();
        return;
    }
    const actionEl = target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.action;
    const id = actionEl.dataset.id;
    if (action === 'close') {
        view.open = false;
        view.editing = null;
        view.arcEditing = null;
        view.editingKind = null;
        renderOverlay();
    } else if (action === 'scan') {
        if (runBusy) stopRun(); else processNext({ manual: true });
    } else if (action === 'jump') {
        jumpToMessage(actionEl.dataset.message);
    } else if (action === 'edit') {
        view.editing = id;
        renderOverlay();
    } else if (action === 'add') {
        view.editing = 'new';
        renderOverlay();
    } else if (action === 'editor-cancel') {
        view.editing = null;
        renderOverlay();
    } else if (action === 'pin') {
        const card = cardById(id);
        if (!card) return;
        card.pinned = !card.pinned;
        card.updatedAt = nowIso();
        saveState();
        updatePrompt();
        renderOverlay();
    } else if (action === 'approve') {
        const card = cardById(id);
        if (!card) return;
        card.review = 'auto';
        card.stale = false;
        card.updatedAt = nowIso();
        saveState();
        updatePrompt();
        renderOverlay();
    } else if (action === 'approve-all') {
        let count = 0;
        for (const card of state.cards) {
            if (card.review === 'new' && !card.stale) {
                card.review = 'auto';
                card.updatedAt = nowIso();
                count += 1;
            }
        }
        saveState();
        updatePrompt();
        renderOverlay();
        notify(`${count} draft${count === 1 ? '' : 's'} approved.`, 'success');
    } else if (action === 'archive') {
        const card = cardById(id);
        if (!card) return;
        card.archived = true;
        card.updatedAt = nowIso();
        saveState();
        updatePrompt();
        renderOverlay();
    } else if (action === 'promote') {
        if (!settings.crossChat) {
            notify('Enable cross-chat memories in Saga settings first.', 'warning');
            return;
        }
        const result = promoteCard(state, ctx(), id, settings);
        if (!result.ok) {
            notify(result.error, 'warning');
            return;
        }
        saveState();
        refreshVault();
        updatePrompt();
        renderOverlay();
        renderSettings();
        notify(`Promoted to ${result.label} cross-chat memory.`, 'success');
    } else if (action === 'arc-edit') {
        editArc(id);
    } else if (action === 'arc-archive') {
        setArcArchive(id, true);
    } else if (action === 'arc-unarchive') {
        setArcArchive(id, false);
    } else if (action === 'arc-delete') {
        removeArc(id);
    } else if (action === 'arc-regenerate') {
        regenerateChapterArc(id);
    } else if (action === 'arc-editor-cancel') {
        view.arcEditing = null;
        renderOverlay();
    } else if (action === 'chapters-archived') {
        view.archivedOpen = !view.archivedOpen;
        renderOverlay();
    } else if (action === 'chapters-deleted') {
        view.deletedOpen = !view.deletedOpen;
        renderOverlay();
    } else if (action === 'manage-kinds' || action === 'kinds-done' || action === 'kinds-cancel') {
        view.editingKind = action === 'manage-kinds' ? 'all' : null;
        renderOverlay();
    } else if (action === 'kind-delete') {
        deleteKind(actionEl.dataset.kind);
    } else if (action === 'card-delete') {
        deleteCard(id);
    } else if (action === 'card-archive') {
        const card = cardById(id);
        setCardArchive(id, !card?.archived);
    } else if (action === 'refresh-recall') {
        updatePrompt();
        renderOverlay();
    } else if (action === 'open-settings') {
        view.open = false;
        renderOverlay();
        openExtensionSettings();
    } else if (action === 'export') {
        exportState();
    } else if (action === 'import') {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'application/json,.json';
        input.addEventListener('change', () => {
            const file = input.files?.[0];
            if (file) importFile(file);
        });
        input.click();
    }
}

function onRootChange(event) {
    if (event.target.id === 'saga-kind') {
        view.kind = event.target.value;
        renderOverlay();
    } else if (event.target.id === 'saga-filter') {
        view.filter = event.target.value;
        renderOverlay();
    } else if (event.target.id === 'saga-pov') {
        view.pov = event.target.value;
        updatePrompt();
        renderOverlay();
    }
}

function onRootInput(event) {
    if (event.target.matches('.saga-kind-manager input[name=enabled]')) {
        const field = event.target;
        setKindEnabled(field.dataset.kind, field.checked);
        // Re-render can be a no-op (last kind on): keep the visible state honest.
        field.checked = isKindActive(field.dataset.kind);
        return;
    }
    if (event.target.id === 'saga-search') {
        view.query = event.target.value;
        renderOverlay();
    }
}

function onRootSubmit(event) {
    if (event.target.matches('[data-saga-form=editor]')) {
        event.preventDefault();
        saveEditor(event.target);
    } else if (event.target.matches('[data-saga-form=arc]')) {
        event.preventDefault();
        saveArc(event.target);
    }
}

function onMessageChanged(index, reason) {
    invalidateWorld(gm.world, Number(index));
    gm.save();
    gm.dismiss(ctx().chat[index]);
    gm.dismiss(ctx().chat[Number(index) + 1]);
    renderSettings();
    const number = Number(index);
    if (!Number.isFinite(number)) return;
    const count = markMessageChanged(state, number);
    saveState();
    updatePrompt();
    if (count) {
        view.status = `${count} record${count === 1 ? '' : 's'} marked stale after a message ${reason}.`;
        renderOverlay();
        renderSettings();
    }
}

function onMessageDeleted(index) {
    const number = Number(index);
    if (!Number.isFinite(number)) return;
    invalidateWorld(gm.world, number);
    gm.save();
    const result = handleMessageDeleted(state, number);
    saveState();
    updatePrompt();
    view.status = `Message deleted: ${result.cards} memories and ${result.arcs} chapters need review.`;
    renderOverlay();
    renderSettings();
}

function onChatChanged() {
    resetGm();
    loadSettings();
    ensureLauncher();
    loadChat();
}

function bindEvents() {
    const c = ctx();
    if (!c.eventSource) return;
    c.eventSource.on(c.eventTypes.APP_READY, () => {
        loadSettings();
        ensureLauncher();
        mountSettings();
        loadChat();
    });
    c.eventSource.on(c.eventTypes.EXTENSION_SETTINGS_LOADED, () => {
        loadSettings();
        renderSettings();
        updatePrompt();
    });
    c.eventSource.on(c.eventTypes.CHAT_CHANGED, onChatChanged);
    c.eventSource.on(c.eventTypes.MESSAGE_RECEIVED, (index, type) => {
        if (!gmReady() || settings.gmMode === 'silent' || type === 'first_message') return;
        const message = ctx().chat[index];
        gm.queue(message);
        if (gm.peek(message)) {
            gmStatus = '';
            globalThis.toastr?.info?.('GM request queued for your next turn. Dismiss in Saga settings.', 'Saga');
        }
        renderSettings();
    });
    c.eventSource.on(c.eventTypes.GENERATION_STOPPED, () => gmController?.abort());
    c.eventSource.on(c.eventTypes.CHAT_LOADED, () => setTimeout(onChatChanged, 0));
    c.eventSource.on(c.eventTypes.GENERATION_ENDED, () => {
        clearGmPrompts();
        autoChain = 0;
        scheduleAuto();
    });
    c.eventSource.on(c.eventTypes.MESSAGE_EDITED, index => onMessageChanged(index, 'edited'));
    c.eventSource.on(c.eventTypes.MESSAGE_SWIPED, index => onMessageChanged(index, 'swiped'));
    c.eventSource.on(c.eventTypes.MESSAGE_DELETED, index => {
        const last = ctx().chat.at(-1);
        if (!last?.is_user) gm.dismiss(last);
        onMessageDeleted(index);
        renderSettings();
    });
    c.eventSource.on(c.eventTypes.GROUP_UPDATED, () => {
        view.povNames = povOptions(ctx());
        refreshVault();
        updatePrompt();
        renderOverlay();
        renderSettings();
    });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !view.open) return;
        if (view.editing) {
            view.editing = null;
            renderOverlay();
            return;
        }
        if (view.arcEditing) {
            view.arcEditing = null;
            renderOverlay();
            return;
        }
        if (view.editingKind) {
            view.editingKind = null;
            renderOverlay();
            return;
        }
        view.open = false;
        renderOverlay();
    });
}

function init() {
    if (booted) return;
    booted = true;
    resetGm();
    loadSettings();
    ensureRoot();
    if (!ensureLauncher()) {
        console.warn(LOG, 'right navigation holder is not ready');
        setTimeout(() => ensureLauncher(), 2000);
    }
    mountSettings();
    loadChat();
    bindEvents();
    globalThis.sagaBeforeGeneration = beforeGeneration;
    globalThis.Saga = {
        filterStreamingText: text => settings.enabled && settings.assisted && settings.gmMode !== 'silent' && settings.gmProfile ? hideSignal(text) : text,
        open: (tab = 'memories') => { view.open = true; view.tab = tab === 'story' ? 'memories' : tab; renderOverlay(); },
        close: () => { view.open = false; renderOverlay(); },
        refresh: () => { loadSettings(); loadChat(); },
        scan: () => processNext({ manual: true }),
        scanAll,
        export: exportState,
        import: importData,
        getState: () => structuredClone(state),
        getSettings: () => structuredClone(settings),
        getInjection: () => structuredClone(injection),
    };
    console.log(LOG, 'ready');
}

jQuery(async () => {
    const c = ctx();
    c.eventSource?.on(c.eventTypes.APP_READY, init);
    if (document.getElementById('sheld')) init();
});

