// Deterministic retrieval. Embeddings are optional later; this path must
// always work offline and explain why a memory was selected.

import { cardTerms, isExpired, isKindEnabled, isLive, isVisible } from './schema.js';
import { jaccard, normalizeText, tokenize, truncate } from './util.js';

export function queryFromChat(chat, { limit = 3 } = {}) {
    const messages = Array.isArray(chat) ? chat : [];
    const parts = [];
    for (let index = messages.length - 1; index >= 0 && parts.length < limit; index -= 1) {
        const message = messages[index];
        if (!message || message.is_system) continue;
        const text = String(message.mes ?? message.content ?? '').trim();
        if (text) parts.unshift(text);
    }
    return truncate(parts.join('\n'), 3000);
}

function idfFor(docs) {
    const df = new Map();
    for (const terms of docs) {
        for (const term of new Set(terms)) df.set(term, (df.get(term) || 0) + 1);
    }
    const total = Math.max(1, docs.length);
    const idf = new Map();
    for (const [term, count] of df) idf.set(term, Math.log(1 + total / (1 + count)));
    return idf;
}

function lexicalScore(queryTerms, docTerms, idf) {
    const counts = new Map();
    for (const term of docTerms) counts.set(term, (counts.get(term) || 0) + 1);
    let score = 0;
    let matched = 0;
    for (const term of new Set(queryTerms)) {
        const tf = counts.get(term) || 0;
        if (!tf) continue;
        matched += 1;
        score += (idf.get(term) || 0.4) * ((tf * 2.2) / (tf + 1.2));
    }
    return { score, matched };
}

export function scoreCards(cards, query, { pov = '', lastIndex = 0, includeUnreviewed = true, minImportance = 1, disabledKinds = [] } = {}) {
    const queryTerms = tokenize(query);
    const candidates = (cards || []).filter(card =>
        isLive(card, { includeUnreviewed })
        && !isExpired(card, lastIndex)
        && card.importance >= minImportance
        && isKindEnabled(card.kind, disabledKinds)
        && isVisible(card, pov));
    const docs = candidates.map(cardTerms);
    const idf = idfFor(docs);
    const normalizedQuery = normalizeText(query);
    return candidates.map((card, index) => {
        const lexical = lexicalScore(queryTerms, docs[index], idf);
        let entity = 0;
        const names = [...card.participants, card.location, ...card.entities, ...card.keywords].filter(Boolean);
        for (const name of names) {
            const needle = normalizeText(name);
            if (needle.length >= 3 && normalizedQuery.includes(needle)) entity += 0.45;
        }
        entity = Math.min(1.35, entity);
        const age = Math.max(0, lastIndex - Math.max(card.from, 0));
        const recency = 0.3 * Math.exp(-age / 90);
        const importance = (card.importance - 2) * 0.18;
        const longevity = card.expiration === 'permanent' ? 0.1 : card.expiration === 'scene' ? -0.06 : 0;
        const pin = card.pinned ? 1.5 : 0;
        const open = card.status === 'open' ? 0.22 : 0;
        const promise = card.kind === 'promise' ? 0.18 : 0;
        const access = Math.log1p(Math.max(0, card.accessCount)) * 0.08;
        const score = lexical.score + entity + recency + importance + longevity + pin + open + promise + access;
        return {
            card,
            score: Number(score.toFixed(3)),
            matched: lexical.matched,
            reasons: [
                lexical.matched ? `${lexical.matched} term${lexical.matched === 1 ? '' : 's'} matched` : '',
                entity ? 'named entity in query' : '',
                card.pinned ? 'pinned' : '',
                card.status === 'open' ? 'open thread' : '',
            ].filter(Boolean).join(', ') || 'importance and recency',
        };
    }).sort((a, b) => b.score - a.score);
}

export function selectCards(scored, { max = 8 } = {}) {
    const selected = [];
    const selectedTerms = [];
    for (const item of scored) {
        if (selected.length >= max) break;
        const terms = cardTerms(item.card);
        if (selectedTerms.some(previous => jaccard(previous, terms) >= 0.82)) continue;
        selected.push(item);
        selectedTerms.push(terms);
    }
    return selected;
}

export function scoreArcs(arcs, query, { lastIndex = 0 } = {}) {
    const queryTerms = tokenize(query);
    const live = (arcs || []).filter(arc => !arc.stale && !arc.archived && !arc.deleted && arc.text);
    const docs = live.map(arc => tokenize(`${arc.title} ${arc.text} ${(arc.characters || []).join(' ')}`));
    const idf = idfFor(docs);
    return live.map((arc, index) => {
        const lexical = lexicalScore(queryTerms, docs[index], idf);
        const age = Math.max(0, lastIndex - Math.max(arc.to, 0));
        const recency = 0.25 * Math.exp(-age / 160);
        return {
            arc,
            score: Number((lexical.score + recency).toFixed(3)),
            reasons: lexical.matched ? `${lexical.matched} chapter term${lexical.matched === 1 ? '' : 's'} matched` : 'chapter continuity',
        };
    }).sort((a, b) => b.score - a.score);
}

export function selectArcs(arcs, query, { max = 4, lastIndex = 0 } = {}) {
    const ordered = [...(arcs || [])].filter(arc => !arc.stale && !arc.archived && !arc.deleted && arc.text).sort((a, b) => a.from - b.from);
    if (!ordered.length) return [];
    const first = ordered[0];
    const latest = ordered[ordered.length - 1];
    const scored = scoreArcs(ordered, query, { lastIndex });
    const chosen = [];
    const add = (arc, reasons) => {
        if (!arc || chosen.some(item => item.arc.id === arc.id) || chosen.length >= max) return;
        chosen.push({ arc, reasons });
    };
    add(first, 'story opening');
    add(latest, 'most recent chapter');
    for (const item of scored) add(item.arc, item.reasons);
    return chosen.sort((a, b) => a.arc.from - b.arc.from);
}

export function cardKindBucket(card) {
    if (card.audience === 'private') return 'private';
    if (card.status === 'open' || (card.kind === 'thread' && card.status !== 'resolved')) return 'open';
    if (['fact', 'world', 'item', 'promise', 'relationship'].includes(card.kind)) return 'truth';
    return 'event';
}

export function cardLine(card, { width = 260 } = {}) {
    return `- ${card.title}: ${truncate(card.text, width)}`;
}
