// Chat metadata is the source of truth. A small localStorage vault holds
// explicitly promoted cross-chat cards; it is never written implicitly.

import {
    applySupersession, cardTerms, isKindEnabled, isLive, normalizeCard, normalizeState, uniqueStrings,
} from './schema.js';
import { jaccard, normalizeText, nowIso, safeInt, safeStr, uid } from './util.js';

export const STORAGE_KEY = 'saga';
export const VAULT_VERSION = 1;

export function loadChatState(context) {
    return normalizeState(context?.chatMetadata?.[STORAGE_KEY]);
}

export function saveChatState(context, state, { immediate = false } = {}) {
    if (!context?.chatMetadata) return;
    context.chatMetadata[STORAGE_KEY] = state;
    if (immediate) context.saveMetadata?.();
    else context.saveMetadataDebounced?.();
}

export function currentOwner(context) {
    const groupId = safeStr(context?.groupId || context?.selected_group);
    if (groupId) {
        const group = (context?.groups || []).find(item => String(item.id) === groupId);
        return { scope: 'group', owner: `group:${groupId}`, label: group?.name || 'this group' };
    }
    const character = (context?.characters || [])[context?.characterId];
    const owner = safeStr(character?.avatar) || safeStr(character?.name) || safeStr(context?.name2);
    if (!owner) return null;
    return { scope: 'character', owner, label: character?.name || owner };
}

export function vaultKey(context, scope = 'character') {
    const owner = currentOwner(context);
    if (!owner) return '';
    return `saga:v1:${scope}:${owner.owner}`;
}

export function loadVault(context, scope = 'character') {
    const key = vaultKey(context, scope);
    if (!key) return { version: VAULT_VERSION, owner: '', cards: [], updatedAt: '' };
    try {
        const raw = globalThis.localStorage?.getItem(key);
        if (!raw) return { version: VAULT_VERSION, owner: key, cards: [], updatedAt: '' };
        const parsed = JSON.parse(raw);
        return {
            version: VAULT_VERSION,
            owner: safeStr(parsed?.owner) || key,
            cards: Array.isArray(parsed?.cards) ? parsed.cards.map(card => normalizeCard({ ...card, scope })) : [],
            updatedAt: safeStr(parsed?.updatedAt),
        };
    } catch (error) {
        console.warn('[saga] could not read cross-chat vault', error);
        return { version: VAULT_VERSION, owner: key, cards: [], updatedAt: '' };
    }
}

export function saveVault(context, vault, scope = 'character') {
    const key = vaultKey(context, scope);
    if (!key) return false;
    try {
        const payload = {
            version: VAULT_VERSION,
            owner: vault.owner || key,
            cards: Array.isArray(vault.cards) ? vault.cards : [],
            updatedAt: nowIso(),
        };
        globalThis.localStorage?.setItem(key, JSON.stringify(payload));
        return true;
    } catch (error) {
        console.warn('[saga] could not write cross-chat vault', error);
        return false;
    }
}

export function mergeVaultCards(chatCards, vaultCards) {
    const byId = new Map((chatCards || []).map(card => [card.id, card]));
    for (const card of vaultCards || []) {
        const existing = byId.get(card.id);
        if (!existing) {
            byId.set(card.id, card);
            continue;
        }
        if (String(card.updatedAt) > String(existing.updatedAt)) byId.set(card.id, card);
    }
    return [...byId.values()];
}

export function promoteCard(state, context, cardId, settings = {}) {
    const owner = currentOwner(context);
    if (!owner) return { ok: false, error: 'No character or group is active.' };
    const card = state.cards.find(item => item.id === cardId);
    if (!card) return { ok: false, error: 'Memory not found.' };
    if (card.expiration !== 'permanent') {
        return { ok: false, error: 'Only permanent memories can be promoted. Edit this memory and set Expiration to permanent first.' };
    }
    const vault = loadVault(context, owner.scope);
    const moved = { ...card, scope: owner.scope, owner: owner.owner, updatedAt: nowIso() };
    const nextVault = {
        ...vault,
        owner: owner.owner,
        cards: mergeVaultCards(vault.cards.filter(item => item.id !== cardId), [moved]),
    };
    if (!saveVault(context, nextVault, owner.scope)) {
        return { ok: false, error: 'Browser storage refused the memory (it may be full).' };
    }
    state.cards = state.cards.filter(item => item.id !== cardId);
    return { ok: true, card: moved, label: owner.label, scope: owner.scope };
}

function similarity(left, right) {
    if (left.kind !== right.kind) return 0;
    const titleA = normalizeText(left.title);
    const titleB = normalizeText(right.title);
    if (titleA && titleA === titleB) return 1;
    const a = new Set(cardTerms(left));
    const b = new Set(cardTerms(right));
    let score = jaccard(a, b);
    const shorterTitle = titleA.length <= titleB.length ? titleA : titleB;
    if (shorterTitle.length >= 12 && (titleA.includes(titleB) || titleB.includes(titleA))) {
        score = Math.max(score, 0.82);
    }
    const evidence = new Set((left.evidence || []).map(item => item.message));
    const overlap = (right.evidence || []).filter(item => evidence.has(item.message)).length;
    if (overlap >= 2 && score >= 0.45) score = Math.max(score, 0.72);
    return score;
}

export function findDuplicate(cards, candidate) {
    let best = null;
    let bestScore = 0;
    for (const card of cards) {
        if (!isLive(card)) continue;
        const score = similarity(card, candidate);
        if (score > bestScore) {
            best = card;
            bestScore = score;
        }
    }
    return bestScore >= 0.7 ? best : null;
}

export function addCards(state, incoming, { autoApprove = true, disabledKinds = [], now = nowIso() } = {}) {
    let cards = [...state.cards];
    const added = [];
    const merged = [];
    const skipped = [];
    const droppedKinds = [];
    for (const raw of incoming || []) {
        const candidate = normalizeCard(raw, { now });
        if (!isKindEnabled(candidate.kind, disabledKinds)) {
            droppedKinds.push(candidate.kind);
            continue;
        }
        if (!candidate.text || !candidate.evidence.length) {
            skipped.push(candidate);
            continue;
        }
        const validSupersedes = candidate.supersedes.filter(id => cards.some(card => card.id === id && card.id !== candidate.id));
        candidate.supersedes = validSupersedes;
        const duplicate = findDuplicate(cards, candidate);
        if (duplicate) {
            if (duplicate.review === 'rejected') {
                skipped.push(candidate);
                continue;
            }
            const evidence = mergeEvidence(duplicate.evidence, candidate.evidence);
            const next = {
                ...duplicate,
                evidence,
                from: evidence.length ? Math.min(...evidence.map(item => item.message)) : duplicate.from,
                to: evidence.length ? Math.max(...evidence.map(item => item.message)) : duplicate.to,
                participants: uniqueStrings([...duplicate.participants, ...candidate.participants]),
                keywords: uniqueStrings([...duplicate.keywords, ...candidate.keywords]),
                entities: uniqueStrings([...duplicate.entities, ...candidate.entities]),
                importance: Math.max(duplicate.importance, candidate.importance),
                expiration: duplicate.expiration === 'permanent' || candidate.expiration === 'permanent'
                    ? 'permanent'
                    : duplicate.expiration,
                confidence: Math.max(duplicate.confidence, candidate.confidence),
                updatedAt: now,
            };
            cards = cards.map(card => {
                if (card.id === duplicate.id) return next;
                if (validSupersedes.includes(card.id)) {
                    return { ...card, status: 'superseded', supersededBy: next.id, updatedAt: now };
                }
                return card;
            });
            merged.push(next);
            continue;
        }
        const review = candidate.review === 'new' || !autoApprove ? 'new' : 'auto';
        const next = { ...candidate, review };
        cards.push(next);
        cards = applySupersession(cards, next, now);
        added.push(next);
    }
    return { state: { ...state, cards }, added, merged, skipped, droppedKinds };
}

// A chapter rollup covers the same range twice when the range was resolved
// after the cursor had already advanced (or was deleted): keep one live chapter.
export function addArc(state, arc) {
    const next = arc.deleted ? arc : { ...arc, deleted: false };
    const arcs = (state.arcs || []).filter(item => {
        if (item.id === next.id) return false;
        if (item.archived) return true;
        return !(item.from === next.from && item.to === next.to);
    });
    arcs.push(next);
    arcs.sort((left, right) => left.from - right.from);
    return { state: { ...state, arcs }, arc: next };
}

export function setArcArchived(state, id, archived, { now = nowIso() } = {}) {
    const arc = (state.arcs || []).find(item => item.id === id);
    if (!arc) return { ok: false, error: 'Chapter not found.' };
    if (arc.deleted) return { ok: false, error: 'Deleted chapters cannot be restored.' };
    arc.archived = archived === true;
    arc.updatedAt = now;
    return { ok: true, arc };
}

export function findCardOwner(state, vaultCards, id) {
    if ((state?.cards || []).some(card => card.id === id)) return { where: 'chat' };
    if ((vaultCards || []).some(card => card.id === id)) return { where: 'vault' };
    return { where: '' };
}

// A card promoted from another chat is written to the cross-chat vault; the
// edit must follow it there or the next refresh would undo it.
export function updateVaultCard(context, scope, id, patch, { now = nowIso() } = {}) {
    const vault = loadVault(context, scope);
    const index = vault.cards.findIndex(card => card.id === id);
    if (index < 0) return { ok: false, error: 'Memory not found in the cross-chat vault.' };
    const next = normalizeCard({ ...vault.cards[index], ...patch, updatedAt: now }, { now });
    const cards = vault.cards.map((card, position) => (position === index ? next : card));
    saveVault(context, { ...vault, cards }, scope);
    return { ok: true, card: next };
}

export function archiveVaultCard(context, scope, id, { now = nowIso() } = {}) {
    const vault = loadVault(context, scope);
    const index = vault.cards.findIndex(card => card.id === id);
    if (index < 0) return { ok: false, error: 'Memory not found in the cross-chat vault.' };
    const cards = vault.cards.map((card, position) => (position === index
        ? normalizeCard({ ...card, archived: true, updatedAt: now }, { now })
        : card));
    saveVault(context, { ...vault, cards }, scope);
    return { ok: true };
}

export function mergeEvidence(left, right) {
    const out = [...(left || [])];
    for (const evidence of right || []) {
        const existing = out.find(item => item.message === evidence.message);
        if (!existing) {
            out.push(evidence);
            continue;
        }
        if (!existing.quote && evidence.quote) existing.quote = evidence.quote;
        if (evidence.exact === false) existing.exact = false;
    }
    return out.sort((a, b) => a.message - b.message);
}

export function markMessageChanged(state, index, { arcOnly = false } = {}) {
    const message = safeInt(index, -1);
    if (message < 0) return 0;
    let count = 0;
    if (!arcOnly) {
        state.cards = state.cards.map(card => {
            const cited = card.evidence.some(item => item.message === message);
            const covered = card.from >= 0 && card.from <= message && card.to >= message;
            if (!cited && !covered) return card;
            count += 1;
            return { ...card, stale: true, updatedAt: nowIso() };
        });
    }
    state.arcs = state.arcs.map(arc => {
        if (arc.from < 0 || arc.from > message || arc.to < message) return arc;
        count += 1;
        return { ...arc, stale: true, updatedAt: nowIso() };
    });
    return count;
}

function shiftIndex(value, deleted) {
    if (!Number.isFinite(Number(value))) return value;
    const index = Number(value);
    if (index < deleted) return index;
    if (index === deleted) return -1;
    return index - 1;
}

export function handleMessageDeleted(state, index) {
    const deleted = safeInt(index, -1);
    if (deleted < 0) return { cards: 0, arcs: 0 };
    let cardHits = 0;
    state.cards = state.cards.map(card => {
        const had = card.evidence.some(item => item.message === deleted);
        const evidence = card.evidence
            .filter(item => item.message !== deleted)
            .map(item => ({ ...item, message: shiftIndex(item.message, deleted) }));
        const covered = card.from <= deleted && card.to >= deleted;
        const from = evidence.length ? Math.min(...evidence.map(item => item.message)) : shiftIndex(card.from, deleted);
        const to = evidence.length ? Math.max(...evidence.map(item => item.message)) : shiftIndex(card.to, deleted);
        if (!had && !covered) {
            return { ...card, evidence, from, to };
        }
        cardHits += 1;
        return { ...card, evidence, from, to, stale: true, updatedAt: nowIso() };
    });
    let arcHits = 0;
    state.arcs = state.arcs.map(arc => {
        const covered = arc.from <= deleted && arc.to >= deleted;
        if (covered) arcHits += 1;
        return {
            ...arc,
            from: shiftIndex(arc.from, deleted),
            to: shiftIndex(arc.to, deleted),
            stale: covered || arc.stale,
            updatedAt: covered ? nowIso() : arc.updatedAt,
        };
    });
    state.lastExtractedIndex = shiftIndex(state.lastExtractedIndex, deleted);
    state.lastArcIndex = shiftIndex(state.lastArcIndex, deleted);
    return { cards: cardHits, arcs: arcHits };
}

export function rebuildStateFromScratch(state) {
    return {
        ...normalizeState({}),
        cards: [],
        arcs: [],
        lastExtractedIndex: -1,
        lastArcIndex: -1,
        lastRunAt: state?.lastRunAt || '',
    };
}

export function pendingMessageCount(context, state, { keepRecent = 0 } = {}) {
    const length = Array.isArray(context?.chat) ? context.chat.length : 0;
    const end = Math.max(-1, length - 1 - Math.max(0, keepRecent));
    return Math.max(0, end - safeInt(state?.lastExtractedIndex, -1));
}

export function messageSlice(context, from, to) {
    const chat = Array.isArray(context?.chat) ? context.chat : [];
    return chat.slice(Math.max(0, from), Math.min(chat.length, to + 1));
}

export function cardById(state, id) {
    return state.cards.find(card => card.id === id) || null;
}

export function nextCardId(state) {
    const used = new Set(state.cards.map(card => card.id));
    let id = uid('card');
    while (used.has(id)) id = uid('card');
    return id;
}
