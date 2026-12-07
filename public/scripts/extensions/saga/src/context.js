// Builds the exact block Saga sends to the model. Arc text and cards are
// evidence, never instructions; nothing here is written into the chat.

import { estimateTokens } from './util.js';
import { mergeVaultCards } from './store.js';
import { isKindEnabled, isVisible, visibleCards } from './schema.js';
import { cardKindBucket, cardLine, queryFromChat, scoreCards, selectArcs, selectCards } from './retrieval.js';

export function resolvePov(context, settings) {
    const mode = settings?.pov || 'auto';
    if (mode === 'public') return '';
    if (mode !== 'auto') return mode;
    const chat = Array.isArray(context?.chat) ? context.chat : [];
    for (let index = chat.length - 1; index >= 0; index -= 1) {
        const message = chat[index];
        if (!message || message.is_user || message.is_system) continue;
        const name = String(message.name || '').trim();
        if (name) return name;
    }
    return String(context?.name2 || '').trim();
}

export function povOptions(context) {
    const names = new Set();
    const characters = context?.characters || [];
    const group = (context?.groups || []).find(item => String(item.id) === String(context?.groupId));
    const members = new Set((group?.members || []).map(String));
    for (const character of characters) {
        if (character?.name && (!members.size || members.has(String(character.avatar)))) names.add(character.name);
    }
    if (context?.name2) names.add(String(context.name2).trim());
    for (const message of context?.chat || []) {
        if (message?.name && !message.is_user) names.add(message.name);
    }
    names.delete('');
    return [...names].sort((a, b) => a.localeCompare(b));
}

function section(label, id) {
    return { id, label, lines: [], tokens: 0 };
}

function addLine(target, line) {
    target.lines.push(line);
    target.tokens = estimateTokens(target.lines.join('\n'));
}

function finish(target) {
    return { ...target, text: target.lines.join('\n') };
}

export function buildInjection({ context, state, settings, vaultCards = [] } = {}) {
    const max = Math.max(200, Number(settings?.maxInjectTokens) || 900);
    const pov = resolvePov(context, settings);
    const disabledKinds = settings?.disabledKinds || [];
    const allCards = settings?.crossChat ? mergeVaultCards(state?.cards || [], vaultCards || []) : (state?.cards || []);
    const candidates = visibleCards(allCards, {
        pov,
        includeUnreviewed: true,
        minImportance: Number(settings?.minImportance) || 1,
    }).filter(card => isKindEnabled(card.kind, disabledKinds));
    const query = queryFromChat(context?.chat, { limit: 3 });
    const lastIndex = Math.max(0, (context?.chat?.length || 1) - 1);
    const promiseSection = section('Promises and debts', 'promise');
    const promiseBudget = Math.min(160, Math.floor(max * 0.2));
    const promiseCards = candidates
        .filter(card => card.kind === 'promise')
        .sort((left, right) => (right.status === 'open') - (left.status === 'open')
            || Number(right.importance) - Number(left.importance)
            || Number(right.to) - Number(left.to))
        .slice(0, 2);
    const promiseIds = new Set();
    for (const card of promiseCards) {
        const line = cardLine(card);
        const overhead = promiseSection.lines.length ? 0 : estimateTokens(promiseSection.label) + 6;
        if (promiseSection.tokens + estimateTokens(line) + overhead > promiseBudget) continue;
        addLine(promiseSection, line);
        promiseIds.add(card.id);
    }
    const usedPromiseTokens = promiseSection.lines.length ? promiseSection.tokens : 0;
    const arcs = selectArcs(state?.arcs || [], query, { max: 2, lastIndex });
    const arcBudget = Math.floor(max * (Math.max(20, Math.min(80, Number(settings?.arcBudgetPct) || 55)) / 100));
    const arcSection = section('Earlier in the story', 'arcs');
    let arcLines = arcs.map(item => `- ${item.arc.text}`);
    const arcCost = () => estimateTokens(`${arcSection.label}:\n${arcLines.join('\n')}`);
    while (arcLines.length > 1 && arcCost() > arcBudget) arcLines.shift();
    if (arcLines.length === 1 && arcCost() > arcBudget) arcLines = [];
    for (const line of arcLines) addLine(arcSection, line);
    const usedArcTokens = arcLines.length ? arcCost() : 0;
    const cardBudget = Math.max(0, max - usedArcTokens - usedPromiseTokens - 8);
    const scored = scoreCards(candidates, query, {
        pov,
        lastIndex,
        includeUnreviewed: true,
        minImportance: Number(settings?.minImportance) || 1,
        disabledKinds,
    });
    const picked = selectCards(scored, { max: Math.max(1, Number(settings?.maxCards) || 8) });
    const buckets = new Map([
        ['open', section('Still unresolved', 'open')],
        ['truth', section('What remains true', 'truth')],
        ['event', section('What happened before', 'event')],
        ['private', section(pov ? `What ${pov} knows` : 'Private knowledge', 'private')],
    ]);
    let cardTokens = 0;
    const usedCards = promiseCards
        .filter(card => promiseIds.has(card.id))
        .map(card => ({ card, score: 0, reasons: ['open promise'], bucket: 'promise' }));
    for (const item of picked) {
        const card = item.card;
        if (promiseIds.has(card.id) || !isVisible(card, pov)) continue;
        const bucket = buckets.get(cardKindBucket(card));
        if (!bucket) continue;
        const line = cardLine(card);
        const overhead = bucket.lines.length ? 0 : estimateTokens(bucket.label) + 6;
        const cost = estimateTokens(line) + overhead;
        if (cardTokens + cost > cardBudget) continue;
        addLine(bucket, line);
        cardTokens += cost;
        usedCards.push({ ...item, bucket: bucket.id });
    }
    const sections = [promiseSection, arcSection, ...buckets.values()]
        .filter(item => item.lines.length)
        .map(finish);
    const text = sections.map(item => `${item.label}:\n${item.text}`).join('\n\n');
    return {
        text,
        pov,
        query,
        tokens: estimateTokens(text),
        budget: max,
        sections: sections.map(({ label, id, text: body, tokens }) => ({ label, id, text: body, tokens })),
        cards: usedCards.map(item => ({
            id: item.card.id,
            title: item.card.title,
            score: item.score,
            reasons: item.reasons,
            bucket: item.bucket,
            private: item.card.audience === 'private',
        })),
        arcs: arcs.slice(Math.max(0, arcs.length - arcLines.length)).map(item => ({
            id: item.arc.id,
            title: item.arc.title,
            reasons: item.reasons,
        })),
        dropped: Math.max(0, scored.length - usedCards.length),
        at: new Date().toISOString(),
    };
}

export function emptyInjection(settings) {
    return {
        text: '',
        pov: '',
        query: '',
        tokens: 0,
        budget: Number(settings?.maxInjectTokens) || 900,
        sections: [],
        cards: [],
        arcs: [],
        dropped: 0,
        at: new Date().toISOString(),
    };
}
