// Saga's storage contract. Everything that reaches chat metadata passes through
// these normalizers, so old or partially-written data cannot break the UI.

import { clamp, estimateTokens, nowIso, safeInt, safeStr, tokenize, uid } from './util.js';

export const STATE_VERSION = 1;
export const CARD_KINDS = [
    'event', 'decision', 'promise', 'relationship', 'fact', 'preference',
    'item', 'thread', 'world', 'secret', 'knowledge', 'emotion',
    'scene', 'revelation', 'development', 'detail',
];
export const CARD_STATUS = ['active', 'open', 'resolved', 'superseded'];
export const EXPIRATIONS = ['scene', 'session', 'permanent'];

// Smart-Memory-style durability. Long-term kinds survive across chats;
// session kinds stay useful for this chat; scene kinds age out quickly.
export const KIND_EXPIRATION = {
    fact: 'permanent',
    relationship: 'permanent',
    preference: 'permanent',
    event: 'permanent',
    decision: 'permanent',
    promise: 'permanent',
    item: 'permanent',
    thread: 'permanent',
    world: 'permanent',
    secret: 'permanent',
    knowledge: 'permanent',
    emotion: 'scene',
    scene: 'scene',
    revelation: 'session',
    development: 'session',
    detail: 'session',
};
export const KIND_DESCRIPTIONS = {
    event: 'A significant thing that happened.',
    decision: 'A choice with consequences.',
    promise: 'A vow, oath, pact, or sworn debt.',
    relationship: 'The current state and history of a bond.',
    fact: 'An established truth about the world.',
    preference: 'What the player enjoys: theme, tone, pacing.',
    item: 'An object whose ownership or state matters.',
    thread: 'An unresolved goal, mystery, or plot thread.',
    world: 'Stable setting lore.',
    secret: 'Information hidden from named characters.',
    knowledge: 'What a character knows or believes.',
    emotion: 'An emotional beat tied to the current scene.',
    scene: 'Current or recently completed scene detail.',
    revelation: 'Something discovered or revealed.',
    development: 'How a relationship or situation changed.',
    detail: 'A name, object, or place worth keeping for now.',
};
export const KIND_PLACEHOLDERS = {
    event: 'A declared duel',
    decision: 'She chose exile',
    promise: 'A sworn debt',
    relationship: 'Trust earned',
    fact: 'The river turned red',
    preference: 'Terse replies',
    item: 'The brass key',
    thread: 'The missing heir',
    world: 'The ash coast',
    secret: 'The prince is a changeling',
    knowledge: 'Only the captain knows',
    emotion: 'Quiet grief',
    scene: 'The market at dusk',
    revelation: 'The map was forged',
    development: 'The allies split',
    detail: 'The inn called Black Pine',
};
export const REVIEW_STATES = ['auto', 'new', 'approved', 'edited', 'rejected'];

export function kindLabel(kind) {
    return safeStr(kind).replace(/_/g, ' ').replace(/\b\w/g, char => char.toUpperCase()) || 'Kind';
}

export function kindDescription(kind) {
    return safeStr(KIND_DESCRIPTIONS[kind], kindLabel(kind));
}

// Disabled kinds are excluded from extraction, injection, and review. The
// records themselves are never deleted: disabling is reversible.
export function normalizeDisabledKinds(raw) {
    const list = Array.isArray(raw) ? raw : [];
    const out = [];
    for (const item of list) {
        const kind = safeStr(item).toLowerCase();
        if (!CARD_KINDS.includes(kind) || out.includes(kind)) continue;
        out.push(kind);
    }
    return out;
}

export function isKindEnabled(kind, disabledKinds = []) {
    if (!Array.isArray(disabledKinds) || !disabledKinds.length) return true;
    return !disabledKinds.includes(kind);
}

export function kindExists(kind) {
    return CARD_KINDS.includes(kind);
}

export function filterCardsByKinds(cards, disabledKinds = []) {
    if (!Array.isArray(disabledKinds) || !disabledKinds.length) return Array.isArray(cards) ? cards : [];
    return (Array.isArray(cards) ? cards : []).filter(card => isKindEnabled(card.kind, disabledKinds));
}
export const SCOPES = ['chat', 'character', 'group'];

export const DEFAULT_SETTINGS = {
    enabled: true,
    auto: true,
    profileId: '',
    autoEvery: 6,
    arcEvery: 12,
    batchSize: 12,
    recentTurns: 8,
    maxInjectTokens: 900,
    arcBudgetPct: 55,
    maxCards: 8,
    minImportance: 1,
    autoApprove: true,
    crossChat: false,
    pov: 'auto',
    depth: 3,
    debug: false,
    disabledKinds: [],
};

export function normalizeSettings(raw) {
    const value = raw && typeof raw === 'object' ? raw : {};
    return {
        ...DEFAULT_SETTINGS,
        ...value,
        enabled: value.enabled !== false,
        auto: value.auto !== false,
        profileId: safeStr(value.profileId),
        assisted: value.assisted === true,
        gmProfile: safeStr(value.gmProfile),
        gmProtocol: safeStr(value.gmProtocol),
        gmLimit: clamp(safeInt(value.gmLimit, 3), 1, 10),
        gmCooldown: clamp(safeInt(value.gmCooldown, 0), 0, 10),
        gmExtract: value.gmExtract === true,
        gmProgression: value.gmProgression !== false,
        gmMode: ['silent', 'automatic'].includes(value.gmMode) ? value.gmMode : 'assisted',
        gmTriggers: safeStr(value.gmTriggers),
        autoEvery: clamp(safeInt(value.autoEvery, DEFAULT_SETTINGS.autoEvery), 2, 30),
        arcEvery: clamp(safeInt(value.arcEvery, DEFAULT_SETTINGS.arcEvery), 4, 80),
        batchSize: clamp(safeInt(value.batchSize, DEFAULT_SETTINGS.batchSize), 4, 30),
        recentTurns: clamp(safeInt(value.recentTurns, DEFAULT_SETTINGS.recentTurns), 0, 40),
        maxInjectTokens: clamp(safeInt(value.maxInjectTokens, DEFAULT_SETTINGS.maxInjectTokens), 200, 16384),
        arcBudgetPct: clamp(safeInt(value.arcBudgetPct, DEFAULT_SETTINGS.arcBudgetPct), 20, 80),
        maxCards: clamp(safeInt(value.maxCards, DEFAULT_SETTINGS.maxCards), 1, 24),
        minImportance: clamp(safeInt(value.minImportance, DEFAULT_SETTINGS.minImportance), 1, 3),
        autoApprove: value.autoApprove !== false,
        crossChat: value.crossChat === true,
        pov: safeStr(value.pov, 'auto') || 'auto',
        depth: clamp(safeInt(value.depth, DEFAULT_SETTINGS.depth), 0, 20),
        debug: value.debug === true,
        disabledKinds: normalizeDisabledKinds(value.disabledKinds),
    };
}

export function normalizeEvidence(raw) {
    const list = Array.isArray(raw) ? raw : [];
    const out = [];
    for (const entry of list) {
        if (!entry || typeof entry !== 'object') continue;
        const message = safeInt(entry.message, -1);
        if (message < 0) continue;
        out.push({
            message,
            quote: safeStr(entry.quote),
            exact: entry.exact !== false,
        });
    }
    return out;
}

export function normalizeCard(raw, { now = nowIso() } = {}) {
    const value = raw && typeof raw === 'object' ? raw : {};
    const kind = CARD_KINDS.includes(value.kind) ? value.kind : 'event';
    const status = CARD_STATUS.includes(value.status) ? value.status : 'active';
    const review = REVIEW_STATES.includes(value.review) ? value.review : 'auto';
    const scope = SCOPES.includes(value.scope) ? value.scope : 'chat';
    const audience = value.audience === 'private' ? 'private' : 'public';
    const expiration = EXPIRATIONS.includes(value.expiration)
        ? value.expiration
        : (KIND_EXPIRATION[kind] || 'session');
    const evidence = normalizeEvidence(value.evidence);
    const froms = evidence.map(e => e.message);
    const from = Number.isFinite(Number(value.from)) ? safeInt(value.from, -1) : (froms.length ? Math.min(...froms) : -1);
    const to = Number.isFinite(Number(value.to)) ? safeInt(value.to, -1) : (froms.length ? Math.max(...froms) : from);
    return {
        id: safeStr(value.id) || uid('card'),
        kind,
        title: safeStr(value.title) || 'Untitled memory',
        text: safeStr(value.text),
        evidence,
        from,
        to,
        participants: uniqueStrings(value.participants),
        location: safeStr(value.location),
        storyTime: safeStr(value.storyTime),
        importance: clamp(safeInt(value.importance, 3), 1, 3),
        status,
        expiration,
        audience,
        knowers: uniqueStrings(value.knowers),
        secretsFrom: uniqueStrings(value.secretsFrom),
        keywords: uniqueStrings(value.keywords),
        entities: uniqueStrings(value.entities),
        supersedes: uniqueStrings(value.supersedes),
        supersededBy: safeStr(value.supersededBy),
        scope,
        owner: safeStr(value.owner),
        review,
        confidence: clamp(Number(value.confidence), 0, 1) || 0,
        source: value.source === 'manual' ? 'manual' : 'auto',
        stale: value.stale === true,
        pinned: value.pinned === true,
        archived: value.archived === true,
        accessCount: Math.max(0, safeInt(value.accessCount, 0)),
        createdAt: safeStr(value.createdAt) || now,
        updatedAt: safeStr(value.updatedAt) || now,
        ...(value.meta && typeof value.meta === 'object' ? { meta: value.meta } : {}),
    };
}

// A deleted chapter keeps a tombstone so the scan cursor only ever moves
// forward; defining the same range again replaces the earlier tombstone.
export function normalizeArc(raw, { now = nowIso() } = {}) {
    const value = raw && typeof raw === 'object' ? raw : {};
    const from = safeInt(value.from, -1);
    const to = safeInt(value.to, from);
    return {
        id: safeStr(value.id) || uid('arc'),
        deleted: value.deleted === true,
        title: safeStr(value.title) || 'Untitled chapter',
        text: safeStr(value.text),
        from,
        to,
        cardIds: uniqueStrings(value.cardIds),
        characters: uniqueStrings(value.characters),
        tokens: Math.max(0, safeInt(value.tokens, 0)),
        review: REVIEW_STATES.includes(value.review) ? value.review : 'auto',
        stale: value.stale === true,
        archived: value.archived === true,
        createdAt: safeStr(value.createdAt) || now,
        updatedAt: safeStr(value.updatedAt) || now,
    };
}

export function normalizeState(raw) {
    const value = raw && typeof raw === 'object' ? raw : {};
    const cards = Array.isArray(value.cards) ? value.cards.map(card => normalizeCard(card)) : [];
    const arcs = Array.isArray(value.arcs) ? value.arcs.map(arc => normalizeArc(arc)) : [];
    const seen = new Set();
    const uniqueCards = cards.filter(card => {
        if (seen.has(card.id)) return false;
        seen.add(card.id);
        return true;
    });
    const seenArcs = new Set();
    const uniqueArcs = arcs.filter(arc => {
        if (seenArcs.has(arc.id)) return false;
        seenArcs.add(arc.id);
        return true;
    });
    return {
        version: STATE_VERSION,
        lastExtractedIndex: safeInt(value.lastExtractedIndex, -1),
        lastArcIndex: safeInt(value.lastArcIndex, -1),
        cards: uniqueCards,
        arcs: uniqueArcs,
        lastRunAt: safeStr(value.lastRunAt),
        lastError: safeStr(value.lastError),
    };
}

export function makeCard(raw) {
    return normalizeCard({ ...raw, id: safeStr(raw?.id) || uid('card') });
}

export function deleteArc(state, id, { now = nowIso() } = {}) {
    const arc = (state?.arcs || []).find(item => item.id === id);
    if (!arc) return { ok: false, error: 'Chapter not found.' };
    if (arc.deleted) return { ok: false, error: 'Chapter is already deleted.' };
    // The tombstone stays in place so the next rollup resumes after this range
    // instead of re-summarizing it; a newer scan covers it again.
    Object.assign(arc, {
        deleted: true,
        archived: false,
        title: 'Deleted chapter',
        text: '',
        tokens: 0,
        cardIds: [],
        deletedTitle: arc.title,
        deletedWords: (arc.text || '').split(/\s+/).filter(Boolean).length,
        updatedAt: now,
    });
    return { ok: true, arc };
}

// Undeletes a tombstone in place: the same arc id and the same from/to range are
// reused, so a regenerated chapter lands exactly where its predecessor was. Returns
// the tombstone untouched (ok:false) when the id is unknown or already live.
export function regenerateArc(state, id, patch, { now = nowIso() } = {}) {
    const arc = (state?.arcs || []).find(item => item.id === id);
    if (!arc) return { ok: false, error: 'Chapter not found.' };
    if (!arc.deleted) return { ok: false, error: 'Chapter is not deleted.' };
    const text = safeStr(patch?.text);
    if (!text) return { ok: false, error: 'The chapter recap was empty.' };
    const title = safeStr(patch?.title) || arc.deletedTitle || `Chapter ${safeInt(arc.from, 0) + 1}`;
    Object.assign(arc, {
        deleted: false,
        deletedTitle: '',
        deletedWords: 0,
        title,
        text,
        characters: Array.isArray(patch?.characters) && patch.characters.length
            ? uniqueStrings(patch.characters)
            : uniqueStrings(patch?.characters === undefined ? arc.characters : []),
        cardIds: Array.isArray(patch?.cardIds) ? patch.cardIds.map(item => safeStr(item)).filter(Boolean) : [],
        tokens: safeInt(patch?.tokens, estimateTokens(text)),
        review: 'auto',
        updatedAt: now,
    });
    return { ok: true, arc };
}

export function makeArc(raw) {
    return normalizeArc({ ...raw, id: safeStr(raw?.id) || uid('arc') });
}

export function uniqueStrings(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const item of raw) {
        const text = safeStr(item);
        const key = text.toLowerCase();
        if (!text || seen.has(key)) continue;
        seen.add(key);
        out.push(text);
    }
    return out;
}

export function isVisible(card, pov = '') {
    if (!card || card.audience !== 'private') return true;
    const speaker = safeStr(pov).toLowerCase();
    if (!speaker) return false;
    if (card.secretsFrom.some(name => name.toLowerCase() === speaker)) return false;
    return card.knowers.some(name => name.toLowerCase() === speaker);
}

export function isLive(card, { includeUnreviewed = true } = {}) {
    if (!card || card.archived || card.stale) return false;
    if (card.status === 'superseded' || card.review === 'rejected') return false;
    if (!includeUnreviewed && card.review === 'new') return false;
    return true;
}

export function isExpired(card, lastIndex, { sceneAge = 32 } = {}) {
    if (!card || card.pinned || card.expiration !== 'scene') return false;
    const age = Math.max(0, Number(lastIndex) || 0) - Math.max(0, Number(card.to) || 0);
    return age > sceneAge;
}

export function visibleCards(cards, { pov = '', includeUnreviewed = true, minImportance = 1 } = {}) {
    return (Array.isArray(cards) ? cards : []).filter(card =>
        isLive(card, { includeUnreviewed })
        && card.importance >= minImportance
        && isVisible(card, pov));
}

export function cardSearchText(card) {
    return [card.title, card.text, card.location, card.storyTime, card.participants.join(' '), card.keywords.join(' '), card.entities.join(' ')]
        .filter(Boolean)
        .join(' ');
}

export function cardTerms(card) {
    return tokenize(cardSearchText(card));
}

export function applySupersession(cards, replacement, now = nowIso()) {
    const ids = new Set(replacement?.supersedes || []);
    if (!ids.size) return cards;
    return cards.map(card => {
        if (!ids.has(card.id) || card.id === replacement.id) return card;
        return { ...card, status: 'superseded', supersededBy: replacement.id, updatedAt: now };
    });
}

export function reconcileSupersession(cards) {
    const byId = new Map(cards.map(card => [card.id, card]));
    return cards.map(card => {
        if (!card.supersededBy) return card;
        const next = byId.get(card.supersededBy);
        if (!next || next.archived || next.review === 'rejected') return card;
        return card.status === 'superseded' ? card : { ...card, status: 'superseded' };
    });
}
