// Wayfarer — a campaign surface that lives inside the chat.
// No second transcript, no standalone app: a header, a dock, and per-message echoes.

import { ConnectionManagerRequestService } from '../shared.js';
import { DEFAULT_SETTINGS, PROMPT_KEY } from './src/constants.js';
import { createCampaign, createEntity, normalizeState } from './src/schema.js';
import { applyOps } from './src/ops.js';
import { buildInjection } from './src/snapshot.js';
import { extractContent, recentTranscript, runDirector, summarizeOps } from './src/director.js';
import { runAdoption } from './src/adopt.js';
import { findEntity, grantName, mergeEntities } from './src/entities.js';
import { addEntityTracker, removeTrackerDefinition, saveTrackerDefinition, seedEntityTrackers, syncTrackerFormulas, trackerAppliesTo, trackerDef } from './src/trackers.js';
import { normalizeAbility, preparePlayerAction } from './src/abilities.js';
import { validateFormula } from './src/formula.js';
import { applyBonusesToCheck, checkChip, checkOutcome, checkLabel, rollCheck } from './src/checks.js';
import { buildDeathMessages, deathFromState } from './src/death.js';
import { applyChronicle, chapterReady, chroniclerDue, markChronicleDirty, runChronicler } from './src/chronicle.js';
import { addFact, expireFacts, pinFact, retireFact, updateFact } from './src/facts.js';
import { applyContinuity, markContinuityError, runContinuity } from './src/continuity.js';
import { selectLore } from './src/lore.js';
import { attachSnapshot, findSnapshotBefore, restoreSnapshot, snapshotEntries, trimSnapshotsAfter } from './src/timeline.js';
import { headerHtml } from './src/ui/header.js';
import { dockHtml } from './src/ui/dock.js';
import { echoHtml, endingHtml } from './src/ui/components.js';
import { debounce, nowIso, safeStr, safeInt, clamp, uid, resolveAssistantIndex, truncate } from './src/util.js';
import { getSortedEntries } from '../../world-info.js';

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
    atlasFilter: 'all',
    atlasReveal: false,
    continuityBusy: false,
    loreBusy: false,
    castQuery: '',
    snapshotIndex: -1,
    adoption: null,
    endingDismissed: false,
    context: { tokens: 0, budget: DEFAULT_SETTINGS.budget, sections: [], dropped: [], omitted: 0 },
    characterName: '',
    userName: '',
};
let booted = false;
let dom = { hud: null, dock: null, scrim: null, ending: null, toast: null };
let toastTimer = null;
let composerLock = null;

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

function resolveProfileId(job = 'director') {
    const list = profiles();
    if (job === 'chronicler' || job === 'continuity') {
        const chosen = list.find(p => p.id === (job === 'continuity' ? settings.continuityProfileId : settings.chroniclerProfileId));
        if (chosen) return chosen.id;
        // These jobs are opt-in. Until a separate profile is chosen, they
        // borrow the director's connection rather than silently disabling.
        return resolveProfileId('director');
    }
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
    settings.maxFactsPerTurn = clamp(settings.maxFactsPerTurn, 0, 5);
    settings.checkDie = Number(settings.checkDie) === 100 ? 100 : 20;
    settings.checkMod = settings.checkMod === 'raw' ? 'raw' : 'dnd';
    settings.checkDc = clamp(settings.checkDc, 0, 100);
    settings.chronicleEvery = clamp(Number(settings.chronicleEvery) || 6, 3, 12);
    settings.autoChronicler = settings.autoChronicler !== false;
    settings.autoLore = settings.autoLore !== false;
    settings.loreLimit = clamp(Number(settings.loreLimit) || 6, 0, 8);
    if (!resolveProfileId('director')) {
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
    if (!dom.ending || !dom.ending.isConnected) {
        dom.ending = document.getElementById('wayfarer-ending') || document.createElement('div');
        dom.ending.id = 'wayfarer-ending';
        dom.ending.className = 'wf-ending';
        if (dom.ending.parentElement !== sheld) sheld.appendChild(dom.ending);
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
    const snapshots = snapshotEntries(ctx().chat || []);
    dom.dock.innerHTML = dockHtml(state, { ...view, settings, profiles: profiles(), snapshots });
}

function applyComposerLock() {
    const locked = !!state.active && !!state.death;
    const textarea = document.getElementById('send_textarea');
    const send = document.getElementById('send_but');
    const form = document.getElementById('send_form');
    if (locked) {
        if (!composerLock) {
            composerLock = {
                textarea,
                placeholder: textarea?.placeholder || '',
                sendDisabled: send?.disabled,
            };
        }
        if (textarea) {
            textarea.disabled = true;
            textarea.placeholder = 'The thread has ended. Restore an earlier turn in the journal to continue.';
        }
        if (send) send.disabled = true;
        form?.classList.add('wf-composer-locked');
        document.body.classList.add('wf-has-ended');
    } else {
        if (composerLock) {
            if (composerLock.textarea && composerLock.textarea.isConnected) {
                composerLock.textarea.disabled = false;
                composerLock.textarea.placeholder = composerLock.placeholder;
            }
            if (send && composerLock.sendDisabled === false) send.disabled = false;
            composerLock = null;
        }
        form?.classList.remove('wf-composer-locked');
        document.body.classList.remove('wf-has-ended');
    }
}

function renderEnding() {
    if (!dom.ending) return;
    const open = !!state.death && !view.endingDismissed;
    dom.ending.classList.toggle('is-open', open);
    dom.ending.innerHTML = open ? endingHtml(state) : '';
}

function render() {
    if (!ensureDom()) return;
    updateInjection();
    renderHeader();
    renderDock();
    renderEnding();
    applyComposerLock();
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
        const built = state.active
            ? buildInjection(state, { budget: settings.budget })
            : { text: '', tokens: 0, omitted: 0, sections: [], dropped: [] };
        view.context = {
            tokens: built.tokens,
            budget: settings.budget,
            sections: built.sections,
            dropped: built.dropped,
            omitted: built.omitted,
            text: built.text,
            at: new Date().toISOString(),
        };
        c.setExtensionPrompt(PROMPT_KEY, built.text, 1, 4, false);
    } catch (error) {
        console.warn(LOG, 'prompt injection failed', error);
    }
}

function lastAssistantIndex() {
    return resolveAssistantIndex(ctx().chat, -1);
}

function messageExtra(message) {
    if (!message) return {};
    if (!message.extra || typeof message.extra !== 'string') {
        if (!message.extra || typeof message.extra !== 'object') message.extra = {};
        return message.extra;
    }
    try {
        const parsed = JSON.parse(message.extra);
        message.extra = parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        message.extra = {};
    }
    return message.extra;
}

function addEcho(index) {
    if (!settings.showEchoes) return;
    const chat = ctx().chat || [];
    const message = chat[index];
    const entry = message?.extra ? messageExtra(message).wayfarer : null;
    if (!entry) return;
    const block = document.querySelector(`#chat .mes[mesid="${index}"] .mes_block`);
    if (!block) return;
    block.querySelector('.wf-echo')?.remove();
    const html = echoHtml(entry);
    if (!html) return;
    block.insertAdjacentHTML('beforeend', html);
}

function onMessageSent(index) {
    if (!state.active || state.death) return;
    const message = (ctx().chat || [])[index];
    if (!message || !message.is_user) return;
    const text = message.mes ?? message.content ?? '';
    const action = preparePlayerAction(state, text, index);
    if (action) {
        if (action.errors.length) toast(action.errors[0], 'warn');
        else if (action.chips.length) toast(`${action.names.join(' · ')} invoked.`);
    }
    if (state.pendingCheck && action?.bonuses?.length) {
        state.pendingCheck = applyBonusesToCheck(state.pendingCheck, action.bonuses);
        state.lastCheck = state.pendingCheck;
    }
    if (action || state.pendingCheck) {
        saveState();
        render();
    }
}

function consumePendingTurn(index, { attach = false } = {}) {
    const action = state.pendingAction;
    const check = state.pendingCheck;
    state.pendingAction = null;
    state.pendingBoost = null;
    state.pendingCheck = null;
    if (action || check) {
        if (attach && index >= 0) {
            const message = (ctx().chat || [])[index];
            if (message) {
                const extra = messageExtra(message);
                extra.wayfarer = {
                    ...(extra.wayfarer || {}),
                    at: new Date().toISOString(),
                    chips: [
                        ...(check ? [checkChip(check)] : []),
                        ...(action?.chips || []),
                    ],
                    awards: [],
                };
                saveChatSoon();
                addEcho(index);
            }
        }
        saveState();
        render();
    }
    return { action, check };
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

function clearEcho(index) {
    document.querySelector(`#chat .mes[mesid="${index}"] .wf-echo`)?.remove();
}

function removeEchoesAfter(index) {
    for (const node of document.querySelectorAll('#chat .mes[mesid]')) {
        const id = Number(node.getAttribute('mesid'));
        if (Number.isFinite(id) && id > index) node.querySelector('.wf-echo')?.remove();
    }
}

// Fallback for old chats that predate per-message snapshots. The next director
// pass rebuilds a bounded slice instead of pretending the state was exact.
function markTimelineDirty(index, reason) {
    if (!state.active) return;
    if (index > state.lastMessageIndex) return;
    state.timelineDirty = true;
    const message = (ctx().chat || [])[index];
    if (message && messageExtra(message).wayfarer) {
        delete message.extra.wayfarer;
        clearEcho(index);
        saveChatSoon();
    }
    saveState();
    render();
    toast(`Timeline ${reason}. Wayfarer will rebuild on the next turn.`, 'warn');
}

function restoreToTurn(index) {
    const chat = ctx().chat || [];
    const entry = snapshotEntries(chat).find(item => item.index === Number(index));
    if (!entry) {
        toast('No snapshot is stored at that turn.', 'danger');
        return;
    }
    if (!window.confirm(`Restore the ledger to turn ${entry.seq}? Later messages stay in the chat; their receipts are removed.`)) return;
    state = restoreSnapshot(entry);
    trimSnapshotsAfter(chat, entry.index);
    removeEchoesAfter(entry.index);
    view.snapshotIndex = -1;
    view.endingDismissed = false;
    view.error = '';
    saveState({ immediate: true });
    saveChatSoon();
    render();
    addAllEchoes();
    toast(`Ledger restored to turn ${entry.seq}. Regenerate from here.`, 'warn');
}

async function repairTimeline(index, reason, expectedState = state) {
    if (expectedState !== state || !state.active) return;
    if (view.busy) {
        setTimeout(() => repairTimeline(index, reason, expectedState), 900);
        return;
    }
    const chat = ctx().chat || [];
    const target = chat[index]?.is_user ? index + 1 : index;
    const previous = findSnapshotBefore(chat, target);
    if (!previous) {
        markTimelineDirty(index, reason);
        return;
    }
    state = restoreSnapshot(previous);
    trimSnapshotsAfter(chat, previous.index);
    removeEchoesAfter(previous.index);
    view.snapshotIndex = -1;
    saveState({ immediate: true });
    saveChatSoon();
    render();
    addAllEchoes();
    const pending = [];
    for (let i = target; i < chat.length; i++) {
        const message = chat[i];
        if (message && !message.is_user && !message.is_system) pending.push(i);
    }
    if (!pending.length) {
        toast(`Timeline ${reason}; ledger rewound to turn ${previous.seq}.`, 'warn');
        return;
    }
    // Replay every later assistant turn so a mid-chat edit does not leave a
    // stale tail. A long tail is cheaper to rebuild from the transcript than to
    // replay op by op; the next turn does that rebuild.
    if (pending.length > 8) {
        state.timelineDirty = true;
        saveState();
        render();
        toast(`Timeline ${reason}. The tail is long; it will rebuild on the next turn.`, 'warn');
        return;
    }
    for (const i of pending) {
        await runTurn(i);
        if (!state.active || state.lastMessageIndex !== i) break;
    }
}

const scheduledRepair = debounce((index, reason, expectedState) => {
    repairTimeline(index, reason, expectedState).catch(error => console.error(LOG, error));
}, 750);

const scheduledTurn = debounce((index, expectedState) => {
    runTurn(index, expectedState).catch(error => console.error(LOG, error));
}, 650);

function scheduleTurn(index, expectedState = state) {
    if (expectedState !== state || !state.active || !settings.autoDirector) return;
    if (view.busy) {
        setTimeout(() => scheduleTurn(index, expectedState), 900);
        return;
    }
    scheduledTurn(index, expectedState);
}

function ensureDeath(index = lastAssistantIndex()) {
    if (state.death) return state.death;
    const death = deathFromState(state, state.hero, { messageIndex: index });
    if (death) state.death = death;
    return state.death;
}

async function writeDeathScene(index) {
    const death = state.death;
    if (!death || death.scene) return;
    const runState = state;
    const profileId = resolveProfileId();
    if (!profileId) {
        death.sceneError = 'No free director profile is available for the ending.';
        saveState({ immediate: true });
        render();
        return;
    }
    try {
        const response = await transport(profileId, buildDeathMessages(state, ctx().chat || [], index), 900);
        if (state !== runState || state.death !== death) return;
        const prose = safeStr(extractContent(response), 2400).trim();
        if (!prose) throw new Error('Empty ending');
        death.scene = prose;
        death.sceneError = '';
        death.sceneAt = new Date().toISOString();
        const message = (ctx().chat || [])[index];
        if (message) attachSnapshot(message, state, index);
        saveState({ immediate: true });
        await Promise.resolve(ctx().saveChat?.()).catch(() => {});
        render();
    } catch (error) {
        if (state !== runState || state.death !== death) return;
        death.sceneError = safeStr(error?.message || error, 300);
        saveState({ immediate: true });
        render();
    }
}

async function chronicleTurn(index, { seq = 0 } = {}) {
    const runState = state;
    const profileId = resolveProfileId('chronicler');
    if (!profileId) return { ok: false, error: 'No free chronicler profile is available.' };
    if (!state.chronicle) state.chronicle = { scenes: [], chapters: [], lastSeq: 0, dirty: false, lastError: '', lastAt: null };
    const chat = ctx().chat || [];
    const chronicle = state.chronicle;
    const last = chronicle.scenes[chronicle.scenes.length - 1];
    const lastTo = Number(last?.sourceTo);
    const from = last
        ? (Number.isFinite(lastTo) ? Math.max(0, Math.min(lastTo + 1, index)) : 0)
        : Math.max(0, index - 7);
    const chapter = chapterReady(chronicle);
    try {
        const result = await runChronicler({
            transport,
            profileId,
            state,
            chat,
            messageIndex: index,
            chapter,
            maxTokens: 900,
        });
        if (state !== runState || !state.active) return { ok: false, stale: true };
        const scene = applyChronicle(state, result, { seq, from, to: index });
        if (!scene) return { ok: false, empty: true };
        saveState();
        return { ok: true, scene, chapter: result.chapter };
    } catch (error) {
        if (state !== runState) return { ok: false, stale: true };
        const message = safeStr(error?.message || error, 500);
        // An empty slice is not a failure worth retrying every turn.
        if (!/no new transcript/i.test(message)) markChronicleDirty(state, message);
        else {
            state.chronicle.lastError = message;
            state.chronicle.lastAt = new Date().toISOString();
        }
        saveState();
        return { ok: false, error: message };
    }
}

async function chronicleNow() {
    if (!state.active || view.busy) return;
    const index = lastAssistantIndex();
    if (index < 0) {
        toast('There is no completed turn to chronicle yet.', 'warn');
        return;
    }
    const runState = state;
    const seq = Math.max(1, state.seq || 1);
    view.busy = true;
    render();
    try {
        const result = await chronicleTurn(index, { seq });
        if (state !== runState) return;
        if (result.ok) toast('Chronicle updated: ' + truncate(result.scene.title, 60));
        else if (result.empty) toast('The chronicle already covers this turn.', 'warn');
        else toast(result.error || 'The chronicler could not read this scene.', 'warn');
    } finally {
        view.busy = false;
        render();
    }
}

async function reviewContinuity() {
    if (!state.active || view.busy || view.continuityBusy) return;
    const profileId = resolveProfileId('continuity');
    if (!profileId) {
        toast('No free profile is available for the continuity reviewer.', 'warn');
        return;
    }
    const runState = state;
    const index = lastAssistantIndex();
    if (index < 0) {
        toast('There is no completed turn to review yet.', 'warn');
        return;
    }
    view.busy = true;
    view.continuityBusy = true;
    render();
    try {
        const chat = ctx().chat || [];
        const result = await runContinuity({ transport, profileId, state, chat, messageIndex: index });
        if (state !== runState) return;
        applyContinuity(state, result.findings, { seq: state.seq, transcript: recentTranscript(chat, index, 12) });
        saveState();
        toast(result.findings.length ? 'Continuity review found ' + result.findings.length + ' issue' + (result.findings.length === 1 ? '.' : 's.') : 'No continuity problems found.');
    } catch (error) {
        if (state === runState) {
            markContinuityError(state, error?.message || 'The continuity reviewer failed.');
            saveState();
            toast(error?.message || 'The continuity reviewer failed.', 'warn');
        }
    } finally {
        view.busy = false;
        view.continuityBusy = false;
        render();
    }
}

async function refreshLore(runState = state, index = lastAssistantIndex(), force = false) {
    if (!runState.active || (!force && settings.autoLore === false)) return false;
    try {
        const entries = await getSortedEntries();
        if (runState !== state) return false;
        const transcript = recentTranscript(ctx().chat || [], index, 6);
        runState.lore = {
            entries: selectLore(runState, entries, { transcript, limit: settings.loreLimit, seq: runState.seq }),
            seq: runState.seq,
            at: nowIso(),
        };
        return true;
    } catch (error) {
        console.warn(LOG, 'lorebook retrieval failed', error);
        return false;
    }
}

async function refreshLoreNow() {
    if (!state.active || view.loreBusy || view.busy) return;
    const runState = state;
    view.loreBusy = true;
    render();
    try {
        const ok = await refreshLore(runState, lastAssistantIndex(), true);
        if (state !== runState) return;
        if (ok) {
            saveState();
            toast('Lore refreshed: ' + (state.lore.entries.length || 'no') + ' entr' + (state.lore.entries.length === 1 ? 'y' : 'ies') + '.');
        } else {
            toast('The lorebook could not be read.', 'warn');
        }
    } finally {
        view.loreBusy = false;
        render();
    }
}

async function runTurn(index, expectedState = state) {
    if (expectedState !== state || !state.active || state.death || view.busy) return;
    const runState = state;
    const c = ctx();
    const chat = c.chat || [];
    const message = chat[index];
    if (!message || message.is_user || message.is_system) return;
    if (state.timelineDirty) {
        await rebuildTimeline(index);
        return;
    }
    if (state.lastMessageIndex >= index && messageExtra(message).wayfarer?.seq) return;

    const profileId = resolveProfileId();
    if (!profileId) {
        view.error = 'No free director profile. Choose one in Settings.';
        render();
        return;
    }
    await refreshLore(state, index);
    if (state !== runState || !state.active) return;
    const pending = consumePendingTurn(index);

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
            messageIndex: index,
            maxMemory: settings.maxMemoryPerTurn,
            maxFacts: settings.maxFactsPerTurn,
            source: 'director',
        });
        state.seq = seq;
        expireFacts(state, seq);
        state.lastMessageIndex = index;
        state.timelineDirty = false;
        state.director.lastAt = new Date().toISOString();
        state.director.lastSummary = result.parsed.summary || '';
        state.director.lastError = opResult.errors.join('; ');
        state.director.mode = result.strictUsed ? 'strict' : 'turn';
        const ending = deathFromState(state, state.hero, { messageIndex: index });
        if (ending) state.death = ending;
        let chronicleScene = null;
        if (!ending && settings.autoChronicler !== false && chroniclerDue(state, { every: settings.chronicleEvery })) {
            const chronicleResult = await chronicleTurn(index, { seq });
            if (state !== runState || !state.active) return;
            if (chronicleResult.ok) chronicleScene = chronicleResult.scene;
        }
        const chips = [
            ...(pending.check ? [checkChip(pending.check)] : []),
            ...(pending.action?.chips || []),
            ...opResult.chips.slice(0, 8),
        ];
        if (ending) chips.push({ kind: 'death', label: `${ending.label} exhausted` });
        if (result.strictUsed) chips.push({ kind: 'system', label: 'Strict repair used' });
        if (opResult.errors.length) chips.push({ kind: 'error', label: `${opResult.errors.length} op${opResult.errors.length === 1 ? '' : 's'} skipped` });
        messageExtra(message).wayfarer = {
            seq,
            at: new Date().toISOString(),
            summary: result.parsed.summary || '',
            chips,
            awards: opResult.awards,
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
        attachSnapshot(message, state, index);
        saveState({ immediate: true });
        await Promise.resolve(c.saveChat?.()).catch(() => {});
        addEcho(index);
        render();
        if (ending) await writeDeathScene(index);
        const chronicleNote = chronicleScene ? ` · ${truncate(chronicleScene.title, 42)}` : '';
        toast(`Turn ${seq} recorded${chronicleNote}…`, opResult.errors.length ? 'warn' : '');
    } catch (error) {
        if (state !== runState || !state.active) return;
        // The director never saw the table change. Put the player's check and
        // invoked action back so a retry keeps the same intent (and the same
        // cost, which was already paid when the message was sent).
        if (pending.check) state.pendingCheck = pending.check;
        if (pending.action) state.pendingAction = pending.action;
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
        attachSnapshot(message, state, index);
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
        const rebuilt = (ctx().chat || [])[index];
        if (rebuilt) attachSnapshot(rebuilt, state, index);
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
            hero.level = Math.max(1, safeInt(data.level, hero.level || 1));
            hero.xp = Math.max(0, safeInt(data.xp, hero.xp ?? 0));
            hero.xpMax = Math.max(1, safeInt(data.xpMax, hero.xpMax || 300));
            hero.conditions = safeStr(data.conditions, 500).split(',').map(x => x.trim()).filter(Boolean);
            hero.aliases = safeStr(data.aliases, 500).split(',').map(x => x.trim()).filter(Boolean);
            hero.titles = safeStr(data.titles, 500).split(',').map(x => x.trim()).filter(Boolean);
            for (const row of form.querySelectorAll('[data-res]')) {
                const key = row.dataset.res;
                if (!hero.resources[key]) hero.resources[key] = { label: key.toUpperCase(), cur: 0, max: 100 };
                hero.resources[key].cur = safeInt(data[`res_${key}`], hero.resources[key].cur);
                hero.resources[key].max = Math.max(0, safeInt(data[`resmax_${key}`], hero.resources[key].max));
                if (trackerDef(state, key)?.unlimited) {
                    hero.resources[key].unlimited = true;
                    hero.resources[key].cur = Math.max(0, hero.resources[key].cur);
                } else {
                    delete hero.resources[key].unlimited;
                    hero.resources[key].cur = clamp(hero.resources[key].cur, 0, hero.resources[key].max);
                }
            }
            const stats = {};
            for (const row of form.querySelectorAll('[data-stat]')) {
                const key = row.dataset.stat;
                stats[key] = safeInt(data[`stat_${key}`], 0);
            }
            hero.stats = stats;
            syncTrackerFormulas(state);
            const died = ensureDeath();
            saveState();
            render();
            if (died) writeDeathScene(died.messageIndex >= 0 ? died.messageIndex : lastAssistantIndex());
            toast(died ? 'The last life tracker is empty. The thread ends.' : 'Hero sheet saved.', died ? 'danger' : '');
            break;
        }
        case 'cast-sheet': {
            const entity = state.cast[safeStr(data.id, 80)];
            if (!entity) {
                toast('That cast member is gone.', 'danger');
                break;
            }
            entity.designation = safeStr(data.designation || entity.designation, 120);
            entity.name = safeStr(data.name, 120);
            entity.tier = safeStr(data.tier || entity.tier, 40);
            entity.level = Math.max(1, safeInt(data.level, entity.level || 1));
            entity.status = safeStr(data.status || entity.status, 40);
            entity.avatar = safeStr(data.avatar, 500);
            entity.bio = safeStr(data.bio, 2000);
            entity.goal = safeStr(data.goal, 300);
            entity.color = /^#[0-9a-f]{3,8}$/i.test(String(data.color || '')) ? String(data.color) : '';
            entity.notes = safeStr(data.notes, 2000);
            entity.conditions = safeStr(data.conditions, 500).split(',').map(x => x.trim()).filter(Boolean);
            for (const row of form.querySelectorAll('[data-res]')) {
                const key = row.dataset.res;
                if (!entity.resources[key]) entity.resources[key] = { label: key.toUpperCase(), cur: 0, max: 100 };
                entity.resources[key].cur = safeInt(data[`res_${key}`], entity.resources[key].cur);
                entity.resources[key].max = Math.max(0, safeInt(data[`resmax_${key}`], entity.resources[key].max));
                if (trackerDef(state, key)?.unlimited) {
                    entity.resources[key].unlimited = true;
                    entity.resources[key].cur = Math.max(0, entity.resources[key].cur);
                } else {
                    delete entity.resources[key].unlimited;
                    entity.resources[key].cur = clamp(entity.resources[key].cur, 0, entity.resources[key].max);
                }
            }
            const stats = {};
            for (const row of form.querySelectorAll('[data-stat]')) {
                const key = row.dataset.stat;
                stats[key] = safeInt(data[`stat_${key}`], 0);
            }
            entity.stats = stats;
            syncTrackerFormulas(state);
            saveState();
            render();
            toast('Character saved.');
            break;
        }
        case 'ability': {
            const owner = safeStr(data.owner || 'hero', 80);
            const entity = owner === 'hero' ? state.hero : state.cast[owner];
            if (!entity) {
                toast('That sheet is gone.', 'danger');
                break;
            }
            const name = safeStr(data.name, 120).trim();
            if (!name) {
                toast('An ability needs a name.', 'danger');
                break;
            }
            const id = safeStr(data.ability_id, 60);
            const duplicate = (entity.abilities || []).find(ability => ability.id !== id && ability.name.toLowerCase() === name.toLowerCase());
            if (duplicate) {
                toast(`${name} is already on this sheet.`, 'danger');
                break;
            }
            const costKey = safeStr(data.costKey, 40);
            const costAmount = Math.max(0, safeInt(data.costAmount, 0));
            if (costKey && !entity.resources?.[costKey]) {
                toast('That cost tracker is not on this sheet.', 'danger');
                break;
            }
            if (costKey && costAmount < 1) {
                toast('An active ability with a cost needs a positive amount.', 'danger');
                break;
            }
            const kind = safeStr(data.kind, 20) === 'active' ? 'active' : 'passive';
            const ability = normalizeAbility({
                id: id || uid('ab'),
                name,
                text: safeStr(data.text, 600),
                kind,
                stat: safeStr(data.stat, 40),
                bonus: safeInt(data.bonus, 0),
                costKey: kind === 'active' ? costKey : '',
                costAmount: kind === 'active' ? costAmount : 0,
            }, (entity.abilities || []).length);
            const index = (entity.abilities || []).findIndex(item => item.id === id);
            entity.abilities = entity.abilities || [];
            if (index >= 0) entity.abilities[index] = ability;
            else entity.abilities.push(ability);
            saveState();
            render();
            toast(`${name} saved.`);
            break;
        }
        case 'tracker-add': {
            const owner = safeStr(data.owner, 80);
            const entity = owner === 'hero' ? state.hero : state.cast[owner];
            if (!entity) break;
            const key = safeStr(data.key || data.label, 40);
            if (!key) {
                toast('A tracker needs a key.', 'danger');
                break;
            }
            const added = addEntityTracker(state, entity, {
                key,
                label: safeStr(data.label || key, 24),
                start: safeInt(data.start, 100),
                max: safeInt(data.max, 100),
                visible: true,
                header: entity.kind === 'hero',
            });
            if (added?.error) {
                toast(added.error, 'danger');
                break;
            }
            saveState();
            render();
            toast('Tracker added.');
            break;
        }
        case 'stat-add': {
            const owner = safeStr(data.owner, 80);
            const entity = owner === 'hero' ? state.hero : state.cast[owner];
            const key = safeStr(data.key, 40).toLowerCase();
            if (!entity || !key) break;
            entity.stats[key] = safeInt(data.value, 10);
            syncTrackerFormulas(state);
            saveState();
            render();
            toast('Stat added.');
            break;
        }
        case 'tracker-def': {
            const key = safeStr(data.key || data.newKey, 40);
            if (!key) {
                toast('A tracker needs a key.', 'danger');
                break;
            }
            const scope = safeStr(data.scope || 'hero', 10);
            const previous = trackerDef(state, key);
            if (previous && previous.scope !== scope) {
                const lost = [state.hero, ...Object.values(state.cast || {})]
                    .filter(entity => entity?.resources?.[previous.key] && !trackerAppliesTo({ ...previous, scope }, entity));
                if (lost.length && !window.confirm(`Changing scope removes ${previous.label} from ${lost.length} sheet${lost.length === 1 ? '' : 's'}. Continue?`)) break;
            }
            const startFormula = safeStr(data.startFormula, 160).trim();
            const maxFormula = safeStr(data.maxFormula, 160).trim();
            for (const [field, source] of [['Start formula', startFormula], ['Max formula', maxFormula]]) {
                const check = validateFormula(source);
                if (!check.ok) {
                    toast(`${field}: ${check.error}`, 'danger');
                    return;
                }
            }
            saveTrackerDefinition(state, {
                key,
                label: safeStr(data.label || key, 24),
                scope,
                role: safeStr(data.role, 20),
                start: safeInt(data.start, 100),
                max: safeInt(data.max, 100),
                startFormula,
                maxFormula,
                cap: safeInt(data.cap, 0),
                visible: data.visible === 'on',
                header: data.header === 'on',
                locked: data.locked === 'on',
                unlimited: data.unlimited === 'on',
            });
            saveState();
            render();
            toast('Tracker definition saved.');
            break;
        }
        case 'snapshot': {
            const index = safeInt(data.index, -1);
            const chat = ctx().chat || [];
            const entry = snapshotEntries(chat).find(item => item.index === index);
            if (!entry) {
                toast('That turn snapshot is gone.', 'danger');
                break;
            }
            const next = JSON.parse(JSON.stringify(entry.state));
            for (const row of form.querySelectorAll('[data-snap-owner]')) {
                const owner = row.dataset.snapOwner;
                const entity = owner === 'hero' ? next.hero : next.cast?.[owner];
                if (!entity) continue;
                const kind = row.dataset.snapKind;
                const key = row.dataset.snapKey;
                if (kind === 'resource' && entity.resources?.[key]) {
                    const res = entity.resources[key];
                    const max = Math.max(0, safeInt(row.querySelector('[name="max"]')?.value, res.max));
                    res.max = max;
                    const cur = safeInt(row.querySelector('[name="cur"]')?.value, res.cur);
                    if (trackerDef(next, key)?.unlimited) {
                        res.unlimited = true;
                        res.cur = Math.max(0, cur);
                    } else {
                        delete res.unlimited;
                        res.cur = clamp(cur, 0, max);
                    }
                } else if (kind === 'stat') {
                    entity.stats[key] = safeInt(row.querySelector('[name="value"]')?.value, entity.stats[key] || 0);
                }
            }
            if (entry.message) attachSnapshot(entry.message, next, index);
            else {
                entry.snapshot.state = next;
                entry.snapshot.seq = Math.max(0, safeInt(entry.snapshot.seq, entry.seq));
            }
            if (index === state.lastMessageIndex) {
                state = normalizeState(next);
                state.lastMessageIndex = index;
                state.timelineDirty = false;
            }
            saveState({ immediate: true });
            saveChatSoon();
            view.snapshotIndex = -1;
            render();
            toast(index === state.lastMessageIndex ? 'Turn snapshot saved and applied.' : 'Turn snapshot saved. Restore it to apply.');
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
        case 'fact': {
            const result = addFact(state, {
                type: safeStr(data.type || 'fact', 40),
                text: safeStr(data.text, 500),
                importance: safeInt(data.importance, 3),
                durability: safeStr(data.durability || 'long', 40),
                subjects: safeStr(data.subjects, 500).split(',').map(x => x.trim()).filter(Boolean),
                triggers: safeStr(data.triggers, 500).split(',').map(x => x.trim()).filter(Boolean),
                knownBy: safeStr(data.knownBy, 500).split(',').map(x => x.trim()).filter(Boolean),
            }, { seq: state.seq, source: 'manual', manual: true });
            if (!result.ok) toast(result.error || result.warning || 'Fact not recorded.', 'danger');
            else {
                saveState();
                render();
                toast('Durable fact recorded.');
            }
            break;
        }
        case 'fact-edit': {
            const result = updateFact(state, safeStr(data.id, 80), {
                type: safeStr(data.type || 'fact', 40),
                text: safeStr(data.text, 500),
                importance: safeInt(data.importance, 3),
                durability: safeStr(data.durability || 'long', 40),
                subjects: safeStr(data.subjects, 500).split(',').map(x => x.trim()).filter(Boolean),
                triggers: safeStr(data.triggers, 500).split(',').map(x => x.trim()).filter(Boolean),
                knownBy: safeStr(data.knownBy, 500).split(',').map(x => x.trim()).filter(Boolean),
            });
            if (!result.ok) toast(result.error || 'Fact not saved.', 'danger');
            else {
                saveState();
                render();
                toast('Fact updated.');
            }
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
                ownerId: findEntity(state, data.owner)?.id || '',
                quote: '',
                seq: state.seq,
                messageIndex: state.lastMessageIndex,
                source: 'manual',
                manual: true,
                importance: 2,
                archived: false,
            });
            saveState();
            render();
            break;
        }
        case 'memory-edit': {
            const memory = state.memory.find(m => m.id === safeStr(data.id, 80));
            if (!memory) break;
            memory.text = safeStr(data.text, 800) || memory.text;
            memory.kind = safeStr(data.kind || memory.kind, 40);
            memory.importance = clamp(Number(data.importance) || memory.importance || 2, 1, 3);
            memory.triggers = safeStr(data.triggers, 500).split(',').map(x => x.trim()).filter(Boolean).slice(0, 8);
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
            seedEntityTrackers(state, entity);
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
        case 'check': {
            if (!state.active) break;
            if (state.death) {
                toast('The thread has ended. Restore an earlier turn to continue.', 'danger');
                break;
            }
            if (settings.checks === false) {
                toast('Checks are disabled in Settings.', 'danger');
                break;
            }
            const result = rollCheck(state, state.hero, {
                stat: safeStr(data.stat, 40),
                dc: safeInt(data.dc, settings.checkDc ?? 12),
                die: safeInt(data.die, settings.checkDie ?? 20),
                mode: safeStr(data.mode, 10),
                spendKey: safeStr(data.spendKey, 40),
                spendAmount: safeInt(data.spendAmount, 0),
            });
            if (!result.ok) {
                toast(result.error, 'danger');
                break;
            }
            state.pendingCheck = result.check;
            state.lastCheck = result.check;
            saveState();
            render();
            toast(`${checkLabel(result.check)} — ${checkOutcome(result.check)}`, result.check.success ? '' : 'warn');
            break;
        }
        case 'referee': {
            settings.checks = data.checks === 'on';
            settings.checkDie = safeInt(data.checkDie, 20) === 100 ? 100 : 20;
            settings.checkMod = data.checkMod === 'raw' ? 'raw' : 'dnd';
            settings.checkDc = clamp(data.checkDc, 0, 100);
            saveSettings();
            render();
            toast('Referee settings saved.');
            break;
        }
        case 'settings': {
            settings.directorProfileId = safeStr(data.directorProfileId, 80) || settings.directorProfileId;
            settings.chroniclerProfileId = safeStr(data.chroniclerProfileId, 80);
            settings.continuityProfileId = safeStr(data.continuityProfileId, 80);
            settings.autoChronicler = data.autoChronicler === 'on';
            settings.chronicleEvery = clamp(data.chronicleEvery, 3, 12);
            settings.autoLore = data.autoLore === 'on';
            settings.loreLimit = clamp(data.loreLimit, 0, 8);
            settings.autoDirector = data.autoDirector === 'on';
            settings.strict = data.strict === 'on';
            settings.showEchoes = data.showEchoes === 'on';
            if (settings.showEchoes) addAllEchoes();
            else removeAllEchoes();
            settings.budget = clamp(data.budget, 200, 700);
            settings.maxOps = clamp(data.maxOps, 4, 14);
            settings.maxMemoryPerTurn = clamp(data.maxMemoryPerTurn, 1, 5);
            settings.maxFactsPerTurn = clamp(data.maxFactsPerTurn, 0, 5);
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
        case 'dismiss-ending':
            view.endingDismissed = true;
            render();
            break;
        case 'cancel-check':
            state.pendingCheck = null;
            saveState();
            render();
            toast('Pending check cancelled.');
            break;
        case 'close':
            view.dockOpen = false;
            render();
            break;
        case 'memory-filter':
            view.memoryFilter = target.dataset.filter || 'all';
            render();
            break;
        case 'atlas-filter':
            view.atlasFilter = target.dataset.filter || 'all';
            render();
            break;
        case 'atlas-reveal':
            view.atlasReveal = true;
            render();
            break;
        case 'open-cast': {
            const name = safeStr(target.dataset.name, 120);
            view.tab = 'cast';
            view.castQuery = name;
            view.dockOpen = true;
            render();
            break;
        }
        case 'jump-source': {
            const index = safeInt(target.dataset.index, -1);
            if (index < 0) break;
            view.dockOpen = false;
            render();
            const message = document.querySelector(`#chat .mes[mesid="${index}"]`);
            if (!message) {
                toast('That turn is not in the open chat.', 'warn');
                break;
            }
            message.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
            message.classList.add('wf-source-flash');
            setTimeout(() => message.classList.remove('wf-source-flash'), 1800);
            break;
        }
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
        case 'pin-memory': {
            const memory = state.memory.find(m => m.id === target.dataset.id);
            if (memory) {
                memory.pinned = !memory.pinned;
                saveState();
                render();
            }
            break;
        }
        case 'delete-memory': {
            const memory = state.memory.find(m => m.id === target.dataset.id);
            if (memory && confirm('Delete this memory? The prose and timeline are not affected.')) {
                state.memory = state.memory.filter(m => m.id !== memory.id);
                saveState();
                render();
            }
            break;
        }
        case 'pin-fact': {
            const result = pinFact(state, target.dataset.id);
            if (result.ok) {
                saveState();
                render();
            }
            break;
        }
        case 'retire-fact': {
            const result = retireFact(state, target.dataset.id, { seq: state.seq, reason: 'Retired by the player.', manual: true });
            if (result.ok) {
                saveState();
                render();
                toast('Fact retired. Its history remains in the ledger.');
            }
            break;
        }
        case 'cast-enter': {
            const entity = state.cast[target.dataset.id];
            if (entity) {
                const isPresent = state.present.includes(entity.id);
                state.present = isPresent ? state.present.filter(id => id !== entity.id) : [...state.present, entity.id];
                entity.status = isPresent ? 'absent' : 'present';
                entity.absentSince = isPresent ? Math.max(1, state.seq || 1) : 0;
                saveState();
                render();
            }
            break;
        }
        case 'level-up': {
            state.hero.level = Math.max(1, state.hero.level || 1) + 1;
            state.hero.xp = 0;
            state.hero.xpMax = Math.max(state.hero.level * 100, Math.round((state.hero.xpMax || 300) * 1.25));
            syncTrackerFormulas(state);
            saveState();
            render();
            toast(`Level ${state.hero.level}.`);
            break;
        }
        case 'remove-resource':
        case 'remove-npc-resource': {
            const owner = target.dataset.id || (action === 'remove-resource' ? 'hero' : '');
            const entity = owner === 'hero' ? state.hero : state.cast[owner];
            if (!entity) break;
            const key = target.dataset.key;
            if (!window.confirm(`Remove ${entity.resources[key]?.label || key} from this sheet?`)) break;
            delete entity.resources[key];
            entity.trackerOptOut = [...new Set([...(entity.trackerOptOut || []), key])];
            saveState();
            render();
            toast('Tracker removed from this sheet.');
            break;
        }
        case 'remove-ability': {
            const owner = target.dataset.owner || 'hero';
            const entity = owner === 'hero' ? state.hero : state.cast[owner];
            const ability = entity?.abilities?.find(item => item.id === target.dataset.id);
            if (!entity || !ability) break;
            if (!window.confirm(`Remove ${ability.name} from this sheet?`)) break;
            entity.abilities = entity.abilities.filter(item => item.id !== ability.id);
            saveState();
            render();
            toast(`${ability.name} removed.`);
            break;
        }
        case 'remove-stat':
        case 'remove-npc-stat': {
            const owner = target.dataset.id || (action === 'remove-stat' ? 'hero' : '');
            const entity = owner === 'hero' ? state.hero : state.cast[owner];
            if (!entity) break;
            delete entity.stats[target.dataset.key];
            syncTrackerFormulas(state);
            saveState();
            render();
            toast('Stat removed.');
            break;
        }
        case 'remove-tracker-def': {
            if (!window.confirm('Remove this tracker from every sheet?')) break;
            removeTrackerDefinition(state, target.dataset.key);
            saveState();
            render();
            toast('Tracker definition removed.');
            break;
        }
        case 'toggle-timeline':
            view.timelineAll = !view.timelineAll;
            render();
            break;
        case 'edit-snapshot':
            view.tab = 'journal';
            view.dockOpen = true;
            view.snapshotIndex = safeInt(target.dataset.index, -1);
            render();
            break;
        case 'cancel-snapshot':
            view.snapshotIndex = -1;
            render();
            break;
        case 'rewind':
            restoreToTurn(safeInt(target.dataset.index, -1));
            break;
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
        case 'chronicle-now':
            chronicleNow();
            break;
        case 'continuity-review':
            reviewContinuity();
            break;
        case 'refresh-lore':
            refreshLoreNow();
            break;
        case 'retry-director': {
            // A failed pass leaves lastMessageIndex on the previous successful
            // turn, so retry the latest failed receipt, then the latest message.
            const chat = ctx().chat || [];
            let index = -1;
            for (let i = chat.length - 1; i >= 0; i--) {
                if (chat[i] && messageExtra(chat[i]).wayfarer?.error) {
                    index = i;
                    break;
                }
            }
            if (index < 0) index = lastAssistantIndex();
            if (index < 0) break;
            const previous = findSnapshotBefore(chat, index);
            if (previous) {
                state = restoreSnapshot(previous);
                trimSnapshotsAfter(chat, previous.index);
                removeEchoesAfter(previous.index);
                saveState({ immediate: true });
                saveChatSoon();
            }
            runTurn(index);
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
    view.snapshotIndex = -1;
    view.endingDismissed = false;
    view.characterName = ctx().characters?.[ctx().characterId]?.name || ctx().name2 || '';
    view.userName = ctx().name1 || '';
    render();
    addAllEchoes();
    if (state.active && state.death && !state.death.scene && !state.death.sceneError) {
        const index = state.death.messageIndex >= 0 ? state.death.messageIndex : lastAssistantIndex();
        writeDeathScene(index);
    }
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
    c.eventSource.on(c.eventTypes.MESSAGE_SENT, (index) => {
        if (Number.isFinite(Number(index))) onMessageSent(Number(index));
    });
    c.eventSource.on(c.eventTypes.GENERATION_ENDED, (index) => {
        // SillyTavern emits chat.length here, which is one past the new
        // assistant message. Resolve to the actual completed message.
        const resolved = resolveAssistantIndex(ctx().chat, index);
        if (resolved >= 0) {
            if (settings.autoDirector) scheduleTurn(resolved);
            else consumePendingTurn(resolved, { attach: true });
        }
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
        if (!Number.isFinite(Number(index))) return;
        scheduledRepair(Number(index), 'edited', state);
        setTimeout(() => addEcho(Number(index)), 0);
    });
    c.eventSource.on(c.eventTypes.MESSAGE_SWIPED, (index) => {
        if (Number.isFinite(Number(index))) scheduledRepair(Number(index), 'swiped', state);
    });
    c.eventSource.on(c.eventTypes.MESSAGE_DELETED, (index) => {
        if (Number.isFinite(Number(index))) scheduledRepair(Number(index), 'deleted', state);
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
