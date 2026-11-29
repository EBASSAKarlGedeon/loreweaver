// The Fact Ledger is durable, typed campaign truth. Unlike the short witnessed
// memory list, these facts survive scenes and are injected when they matter.
// Every model-written fact carries a source quote; a fact is retired, never
// silently rewritten, so the ledger keeps its provenance when it changes.

import { displayName, findEntity } from './entities.js';
import { asArray, clamp, dedupeStrings, nowIso, proseOnly, safeInt, safeStr, uid } from './util.js';

export const FACT_LIMIT = 200;
export const FACT_TYPES = ['world', 'character', 'relationship', 'place', 'item', 'faction', 'event', 'secret', 'fact'];
export const FACT_DURABILITY = ['permanent', 'long', 'scene'];
export const SCENE_FACT_TURNS = 8;
export const FACT_INJECT_LIMIT = 8;

export function defaultLedger() {
    return { facts: [] };
}

export function ledgerFacts(state) {
    if (Array.isArray(state?.ledger)) return state.ledger;
    return asArray(state?.ledger?.facts);
}

function subjectList(state, values) {
    const out = [];
    const seen = new Set();
    for (const value of asArray(values)) {
        const rawName = typeof value === 'string' ? value : (value?.name || value?.id || '');
        const name = safeStr(rawName, 120);
        if (!name) continue;
        const entity = findEntity(state, value?.id || name);
        const id = safeStr(value?.id || entity?.id, 80);
        const key = (id || name).toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ id, name: entity ? displayName(entity) : name });
        if (out.length >= 6) break;
    }
    return out;
}

function normalizeSource(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    return {
        kind: safeStr(source.kind || 'director', 40),
        seq: Math.max(0, safeInt(source.seq, 0)),
        messageIndex: Number.isFinite(Number(source.messageIndex)) ? Math.max(0, safeInt(source.messageIndex, 0)) : null,
        quote: safeStr(source.quote, 600),
    };
}

export function normalizeFact(raw, index = 0, state = null) {
    if (!raw || typeof raw !== 'object') return null;
    const text = safeStr(raw.text || raw.fact || raw.summary, 500);
    if (!text) return null;
    const id = safeStr(raw.id, 80) || uid('fact');
    const type = FACT_TYPES.includes(raw.type) ? raw.type : 'fact';
    const durability = FACT_DURABILITY.includes(raw.durability) ? raw.durability : 'long';
    const supersededBy = safeStr(raw.supersededBy, 80);
    const validFrom = Math.max(0, safeInt(raw.validFrom ?? raw.seq, index));
    const retired = raw.status === 'retired' || !!supersededBy || (raw.validTo !== undefined && raw.validTo !== null);
    const validTo = retired
        ? Math.max(validFrom, safeInt(raw.validTo ?? validFrom, validFrom))
        : null;
    return {
        id,
        type,
        text,
        importance: clamp(safeInt(raw.importance, 3), 1, 5),
        durability,
        subjects: subjectList(state || { cast: {}, hero: {} }, raw.subjects || raw.subjectIds),
        triggers: dedupeStrings(raw.triggers).slice(0, 8).map(value => safeStr(value, 60)),
        source: normalizeSource(raw.source),
        status: retired ? 'retired' : 'active',
        validFrom,
        validTo,
        supersededBy,
        pinned: raw.pinned === true,
        witnessedBy: dedupeStrings(raw.witnessedBy).slice(0, 12),
        knownBy: subjectList(state || { cast: {}, hero: {} }, raw.knownBy || raw.knows),
        retiredReason: safeStr(raw.retiredReason, 300),
        createdAt: safeStr(raw.createdAt, 40) || nowIso(),
        updatedAt: safeStr(raw.updatedAt, 40) || nowIso(),
    };
}

export function normalizeLedger(raw, state = null) {
    const facts = Array.isArray(raw) ? raw : asArray(raw?.facts);
    const seen = new Set();
    const out = [];
    for (const item of facts) {
        const fact = normalizeFact(item, out.length, state);
        if (!fact || seen.has(fact.id)) continue;
        seen.add(fact.id);
        out.push(fact);
    }
    return { facts: out.slice(-FACT_LIMIT) };
}

export function isActiveFact(fact) {
    return !!fact && fact.status === 'active' && !fact.validTo && !fact.supersededBy;
}

export function activeFacts(state) {
    return ledgerFacts(state).filter(isActiveFact);
}

export function selectFacts(state, limit = FACT_INJECT_LIMIT) {
    return activeFacts(state)
        .slice()
        .sort((a, b) => (Number(b.pinned) - Number(a.pinned))
            || (b.importance - a.importance)
            || (b.validFrom - a.validFrom))
        .slice(0, Math.max(0, limit));
}

export function factLines(state, { limit = FACT_INJECT_LIMIT } = {}) {
    const facts = selectFacts(state, limit);
    if (!facts.length) return [];
    return [
        'LONG-TERM FACTS (durable truths; the current scene and sheet override them):',
        ...facts.map(fact => `- [${fact.type}] ${fact.text}`),
    ];
}

export function addFact(state, input, { seq = 0, messageIndex = null, source = 'director', manual = false } = {}) {
    if (!state.ledger || typeof state.ledger !== 'object') state.ledger = defaultLedger();
    if (!Array.isArray(state.ledger.facts)) state.ledger.facts = [];
    const text = safeStr(input?.text || input?.fact, 500);
    if (!text) return { ok: false, error: 'fact.add: text required' };
    if (!proseOnly(text)) return { ok: false, error: 'fact.add: game mechanics are not allowed in a durable fact' };
    const duplicate = activeFacts(state).find(fact => fact.text.toLowerCase() === text.toLowerCase());
    if (duplicate) return { ok: false, warning: 'Duplicate fact skipped.' };

    const id = uid('fact');
    let superseded = null;
    const supersedes = safeStr(input?.supersedes, 100).toLowerCase();
    if (supersedes) {
        superseded = activeFacts(state).find(fact => fact.id.toLowerCase() === supersedes || fact.text.toLowerCase() === supersedes);
        if (!superseded) return { ok: false, error: 'fact.add: superseded fact not found' };
    }

    const now = nowIso();
    const fact = {
        id,
        type: FACT_TYPES.includes(input?.type) ? input.type : 'fact',
        text,
        importance: clamp(safeInt(input?.importance, 3), 1, 5),
        durability: FACT_DURABILITY.includes(input?.durability) ? input.durability : 'long',
        subjects: subjectList(state, input?.subjects || input?.subjectIds),
        triggers: dedupeStrings(input?.triggers).slice(0, 8).map(value => safeStr(value, 60)),
        source: {
            kind: manual ? 'manual' : safeStr(source || 'director', 40),
            seq: Math.max(0, safeInt(seq, 0)),
            messageIndex: Number.isFinite(Number(messageIndex)) ? Math.max(0, safeInt(messageIndex, 0)) : null,
            quote: safeStr(input?.evidence || input?.quote, 600),
        },
        status: 'active',
        validFrom: Math.max(0, safeInt(seq, 0)),
        validTo: null,
        supersededBy: '',
        pinned: input?.pinned === true,
        witnessedBy: dedupeStrings(input?.witnessedBy).slice(0, 12),
        knownBy: subjectList(state, input?.knownBy),
        retiredReason: '',
        createdAt: now,
        updatedAt: now,
    };

    if (superseded) {
        superseded.status = 'retired';
        superseded.validTo = Math.max(superseded.validFrom, safeInt(seq, superseded.validFrom));
        superseded.supersededBy = id;
        superseded.updatedAt = now;
    }

    state.ledger.facts.push(fact);
    if (state.ledger.facts.length > FACT_LIMIT) state.ledger.facts.splice(0, state.ledger.facts.length - FACT_LIMIT);
    return { ok: true, fact, superseded, chip: { kind: 'fact', label: `Fact recorded: ${text.slice(0, 60)}`, detail: text } };
}

export function updateFact(state, id, patch = {}) {
    if (!state) return { ok: false, error: 'fact.update: no state' };
    const fact = ledgerFacts(state).find(item => item.id === id);
    if (!fact) return { ok: false, error: 'fact.update: no fact' };
    if (patch.text !== undefined) {
        const text = safeStr(patch.text, 500);
        if (!text) return { ok: false, error: 'fact.update: text required' };
        if (!proseOnly(text)) return { ok: false, error: 'fact.update: game mechanics are not allowed in a durable fact' };
        fact.text = text;
    }
    if (patch.type !== undefined) fact.type = FACT_TYPES.includes(patch.type) ? patch.type : fact.type;
    if (patch.importance !== undefined) fact.importance = clamp(safeInt(patch.importance, fact.importance), 1, 5);
    if (patch.durability !== undefined) fact.durability = FACT_DURABILITY.includes(patch.durability) ? patch.durability : fact.durability;
    if (patch.subjects !== undefined) fact.subjects = subjectList(state, patch.subjects);
    if (patch.triggers !== undefined) fact.triggers = dedupeStrings(patch.triggers).slice(0, 8).map(value => safeStr(value, 60));
    if (patch.knownBy !== undefined) fact.knownBy = subjectList(state, patch.knownBy);
    fact.updatedAt = nowIso();
    return { ok: true, fact };
}

export function retireFact(state, id, { seq = 0, reason = '', manual = false } = {}) {
    const fact = activeFacts(state).find(item => item.id === id);
    if (!fact) return { ok: false, error: 'fact.retire: no active fact' };
    fact.status = 'retired';
    fact.validTo = Math.max(fact.validFrom, safeInt(seq, fact.validFrom));
    fact.retiredReason = safeStr(reason || (manual ? 'Retired by the player' : 'Retired by the director'), 300);
    fact.updatedAt = nowIso();
    return { ok: true, fact, chip: { kind: 'fact', label: 'Fact retired', detail: fact.text.slice(0, 120) } };
}

export function pinFact(state, id, pinned) {
    const fact = ledgerFacts(state).find(item => item.id === id);
    if (!fact) return { ok: false, error: 'fact.pin: no fact' };
    fact.pinned = pinned === undefined ? !fact.pinned : pinned === true;
    fact.updatedAt = nowIso();
    return { ok: true, fact };
}

export function expireFacts(state, seq) {
    let changed = 0;
    for (const fact of activeFacts(state)) {
        if (fact.durability === 'scene' && safeInt(seq, 0) - fact.validFrom > SCENE_FACT_TURNS) {
            fact.status = 'retired';
            fact.validTo = safeInt(seq, 0);
            fact.retiredReason = 'The scene passed.';
            fact.updatedAt = nowIso();
            changed++;
        }
    }
    return changed;
}

export function factSummary(state) {
    const active = activeFacts(state).length;
    const retired = ledgerFacts(state).length - active;
    return { active, retired };
}
