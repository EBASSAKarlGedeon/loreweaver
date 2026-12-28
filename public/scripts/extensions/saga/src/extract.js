// LLM extraction and chapter rollups. The transport is injected so the
// parsing and evidence rules can be tested without a browser or an API.

import { addArc, addCards } from './store.js';
import { estimateTokens, nowIso, safeInt, safeStr, truncate } from './util.js';
import { isKindEnabled, normalizeArc, normalizeCard, regenerateArc } from './schema.js';
import { buildArcMessages, buildExtractionMessages, buildPromiseMessages, extractContent, hasPromiseLanguage, parseJsonObject, repairMessages } from './prompt.js';

const SIMPLE_KIND_ALIASES = new Map([
    ['event', 'event'], ['events', 'event'],
    ['decision', 'decision'], ['choice', 'decision'],
    ['promise', 'promise'], ['vow', 'promise'], ['oath', 'promise'], ['debt', 'promise'],
    ['relationship', 'relationship'], ['bond', 'relationship'], ['romance', 'relationship'],
    ['fact', 'fact'], ['state', 'fact'], ['truth', 'fact'],
    ['preference', 'preference'], ['like', 'preference'], ['taste', 'preference'],
    ['item', 'item'], ['object', 'item'], ['inventory', 'item'],
    ['thread', 'thread'], ['quest', 'thread'], ['mystery', 'thread'], ['goal', 'thread'],
    ['world', 'world'], ['lore', 'world'], ['place', 'world'],
    ['secret', 'secret'], ['knowledge', 'knowledge'], ['learned', 'knowledge'],
    ['emotion', 'emotion'], ['feeling', 'emotion'], ['beat', 'emotion'],
    ['scene', 'scene'], ['moment', 'scene'],
    ['revelation', 'revelation'], ['reveal', 'revelation'], ['discovery', 'revelation'],
    ['development', 'development'], ['progress', 'development'], ['change', 'development'],
    ['detail', 'detail'], ['specific', 'detail'],
]);

function normalizedKind(value) {
    const key = safeStr(value).toLowerCase();
    return SIMPLE_KIND_ALIASES.get(key) || 'event';
}

function compactText(value, max = 1200) {
    if (Array.isArray(value)) return value.map(item => safeStr(item)).filter(Boolean).join(' ').slice(0, max);
    return truncate(safeStr(value), max);
}

function quoteMatches(quote, text) {
    const left = safeStr(quote).toLowerCase().replace(/\s+/g, ' ').trim();
    const right = safeStr(text).toLowerCase().replace(/\s+/g, ' ').trim();
    if (!left || !right) return false;
    return right.includes(left);
}

const PROMISE_EVIDENCE = /\b(promis(?:e|ed|es|ing)|vow(?:ed|s)?|oath(?:s)?|pact(?:s)?|swear|swore|sworn|pledge(?:d|s)?|give (?:you )?my word|my word)\b/i;
const KEPT_PROMISE = /\b(kept|fulfilled|honou?red)\b[^.!?]{0,40}\bpromise\b/i;
const REMEMBERED_PROMISE = /\b(had|has|have)\s+(?:promised|sworn|vowed)\b/i;
const FUTURE_PROMISE = /\b(will|would|shall|going to|i'd|i'll|we'll|we'd)\b/i;

function findQuoteIndex(quote, chat, from, to) {
    const needle = safeStr(quote).replace(/\s+/g, ' ').trim();
    if (needle.length < 8) return -1;
    for (let index = from; index <= to; index += 1) {
        const source = safeStr(chat[index]?.mes ?? chat[index]?.content);
        if (source && quoteMatches(quote, source)) return index;
    }
    return -1;
}

export function validateCards(raw, { chat, from, to, knownIds = new Set(), autoApprove = true } = {}) {
    const list = Array.isArray(raw) ? raw : [];
    const cards = [];
    const warnings = [];
    for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const kind = normalizedKind(item.kind || item.type);
        const audience = kind === 'secret' || kind === 'knowledge' ? 'private' : (item.audience === 'private' ? 'private' : 'public');
        const entries = Array.isArray(item.evidence)
            ? item.evidence
            : (item.evidence && typeof item.evidence === 'object' ? [item.evidence] : []);
        const evidence = [];
        for (const entry of entries) {
            let index = safeInt(entry?.message ?? entry?.index, -1);
            const quote = safeStr(entry?.quote);
            if ((index < from || index > to || !chat[index]) && quote) {
                index = findQuoteIndex(quote, chat, from, to);
            }
            if (index < from || index > to || !chat[index]) continue;
            const source = safeStr(chat[index].mes ?? chat[index].content);
            if (!source) continue;
            const exact = quoteMatches(quote, source);
            evidence.push({
                message: index,
                quote: exact ? quote : truncate(source, 180),
                exact,
            });
        }
        if (!evidence.length) {
            warnings.push(`Dropped '${safeStr(item.title, 'untitled')}': no evidence in this window.`);
            continue;
        }
        if (kind === 'promise' && !evidence.some(entry => entry.exact && PROMISE_EVIDENCE.test(entry.quote))) {
            warnings.push(`Dropped '${safeStr(item.title, 'untitled')}': no explicit promise in the cited words.`);
            continue;
        }
        if (kind === 'promise') {
            const exactQuotes = evidence.filter(entry => entry.exact).map(entry => entry.quote);
            const onlyRemembered = exactQuotes.length && exactQuotes.every(quote => REMEMBERED_PROMISE.test(quote));
            const onlyKept = exactQuotes.length && exactQuotes.every(quote => KEPT_PROMISE.test(quote) && !FUTURE_PROMISE.test(quote));
            const onlyRetrospective = onlyRemembered || onlyKept;
            if (onlyRetrospective) {
                warnings.push(`Dropped '${safeStr(item.title, 'untitled')}': the promise was only remembered or reported as kept.`);
                continue;
            }
        }
        const promised = compactText(item.what_was_promised ?? item.promise ?? item.promised);
        const promisedBy = safeStr(item.who_promised ?? item.promiser);
        const promisedTo = safeStr(item.to_whom ?? item.recipient);
        const fallbackText = promised
            ? compactText([promisedBy, promisedTo ? `promised ${promisedTo}` : 'promised', promised].filter(Boolean).join(' '))
            : '';
        const text = compactText(item.text ?? item.summary ?? item.description) || fallbackText;
        if (text.length < 8) {
            warnings.push(`Dropped '${safeStr(item.title, 'untitled')}': empty text.`);
            continue;
        }
        const knowers = Array.isArray(item.knowers) ? item.knowers : (Array.isArray(item.knownBy) ? item.knownBy : []);
        const secretsFrom = Array.isArray(item.secretsFrom) ? item.secretsFrom : [];
        let confidence = Number(item.confidence);
        if (!Number.isFinite(confidence)) confidence = 0.55;
        confidence = Math.max(0, Math.min(1, confidence));
        const exactEvidence = evidence.filter(entry => entry.exact).length;
        if (!exactEvidence) {
            confidence = Math.min(confidence, 0.45);
        } else if (exactEvidence < evidence.length) {
            confidence = Math.min(Math.max(confidence, 0.55), 0.85);
        }
        if ((kind === 'secret' || kind === 'knowledge') && !knowers.length) {
            confidence = Math.min(confidence, 0.4);
            warnings.push(`'${safeStr(item.title, 'untitled')}' has no knowers; it will stay out of context until edited.`);
        }
        const supersedes = (Array.isArray(item.supersedes) ? item.supersedes : [])
            .map(id => safeStr(id))
            .filter(id => knownIds.has(id));
        const review = !autoApprove || confidence < 0.5 || ((kind === 'secret' || kind === 'knowledge') && confidence < 0.7) ? 'new' : 'auto';
        const card = normalizeCard({
            kind,
            title: safeStr(item.title) || truncate(promised || text, 64),
            text,
            importance: safeInt(item.importance, 2),
            expiration: safeStr(item.expiration || item.durability),
            participants: Array.isArray(item.participants)
                ? item.participants
                : [promisedBy, promisedTo].filter(Boolean),
            location: safeStr(item.location),
            storyTime: safeStr(item.storyTime ?? item.time),
            status: ['active', 'open', 'resolved'].includes(item.status) ? item.status : (kind === 'thread' ? 'open' : 'active'),
            audience,
            knowers,
            secretsFrom,
            keywords: Array.isArray(item.keywords) ? item.keywords : [],
            entities: Array.isArray(item.entities) ? item.entities : [],
            evidence,
            from: Math.min(...evidence.map(entry => entry.message)),
            to: Math.max(...evidence.map(entry => entry.message)),
            supersedes,
            confidence,
            review,
            source: 'auto',
            stale: false,
        });
        cards.push(card);
    }
    return { cards, warnings };
}

function extractionShape(parsed) {
    if (!parsed || typeof parsed !== 'object') return [];
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed.cards)) return parsed.cards;
    if (Array.isArray(parsed.memories)) return parsed.memories;
    if (Array.isArray(parsed.data)) return parsed.data;
    return [];
}

async function requestJson({ transport, profileId, messages, maxTokens, signal, shape, kind = 'cards' }) {
    const request = async (payload, tokens) => {
        const response = await transport(profileId, payload, tokens, { signal });
        return {
            raw: extractContent(response),
            finish: String(response?.choices?.[0]?.finish_reason || response?.finish_reason || ''),
        };
    };
    const first = await request(messages, maxTokens);
    let parsed = null;
    let partial = null;
    let failure = null;
    try {
        parsed = parseJsonObject(first.raw);
        if (parsed?.__partial) partial = parsed;
        if (!shape(parsed).length && !(parsed && typeof parsed === 'object' && 'cards' in parsed)) {
            failure = new Error('The response did not contain a cards array.');
        }
    } catch (error) {
        failure = error;
    }
    if (parsed && !partial && !failure) return parsed;
    if (signal?.aborted) throw new Error('The request was stopped.');
    try {
        const repaired = await request(repairMessages(first.raw, {
            compact: first.finish === 'length' || Boolean(partial),
            kind,
        }), maxTokens);
        const value = parseJsonObject(repaired.raw);
        if (shape(value).length || (value && typeof value === 'object' && 'cards' in value)) return value;
        failure = new Error('The repaired response did not contain the requested object.');
    } catch (error) {
        failure = error;
    }
    if (partial) return partial;
    throw failure || new Error('The model did not return valid JSON.');
}

export async function runExtraction({ transport, profileId, context, state, settings, from, to, maxTokens = 4096, signal = null }) {
    const chat = Array.isArray(context?.chat) ? context.chat : [];
    const end = Math.min(chat.length - 1, safeInt(to, chat.length - 1));
    const start = Math.max(0, safeInt(from, 0));
    if (start > end) return { state, cards: [], warnings: [], raw: '' };
    const disabledKinds = settings?.disabledKinds || [];
    const knownIds = new Set((state.cards || []).map(card => card.id));
    const messages = buildExtractionMessages({
        chat,
        from: start,
        to: end,
        knownCards: state.cards,
        characters: (context?.characters || []).map(character => character?.name).filter(Boolean),
        userName: context?.name1 || 'User',
        characterName: context?.name2 || 'Character',
        disabledKinds,
    });
    const trackWorld = settings?.assisted && settings?.gmExtract;
    if (trackWorld) {
        messages[0].content += '\nAlso optionally include a top-level "world" object with "facts":[{"key":"state name","value":"confirmed value"}] and "conditions":[{"kind":"phrase|fact|clock","value":"literal phrase, key=value or YYYY-MM-DD HH:mm","issue":"established future event","consult":false}]. Only include explicit public developments. Never infer private knowledge.';
    }
    const parsed = await requestJson({ transport, profileId, messages, maxTokens, signal, shape: extractionShape, kind: 'cards' });
    const { cards, warnings } = validateCards(extractionShape(parsed), {
        chat,
        from: start,
        to: end,
        knownIds,
        autoApprove: settings?.autoApprove !== false,
    });
    if (parsed?.__partial) warnings.push('The model reply was cut off; only complete cards were saved. The next window continues after this batch.');
    let allCards = cards;
    const windowText = chat.slice(start, end + 1).map(message => safeStr(message?.mes ?? message?.content)).join('\n');
    if (!cards.some(card => card.kind === 'promise') && hasPromiseLanguage(windowText) && isKindEnabled('promise', disabledKinds)) {
        try {
            const promiseParsed = await requestJson({
                transport,
                profileId,
                messages: buildPromiseMessages({
                    chat,
                    from: start,
                    to: end,
                    characters: (context?.characters || []).map(character => character?.name).filter(Boolean),
                    userName: context?.name1 || 'User',
                    characterName: context?.name2 || 'Character',
                }),
                maxTokens: Math.min(maxTokens, 1600),
                signal,
                shape: extractionShape,
                kind: 'cards',
            });
            const promiseBatch = validateCards(extractionShape(promiseParsed), {
                chat,
                from: start,
                to: end,
                knownIds,
                autoApprove: settings?.autoApprove !== false,
            });
            const promises = promiseBatch.cards.filter(card => card.kind === 'promise');
            if (promises.length) allCards = [...cards, ...promises];
            warnings.push(...promiseBatch.warnings);
            if (promiseParsed?.__partial) warnings.push('The promise check was cut off; only complete promise cards were saved.');
        } catch (error) {
            if (signal?.aborted) throw error;
            warnings.push(`Promise check skipped: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    const result = addCards(state, allCards, { autoApprove: settings?.autoApprove !== false, disabledKinds });
    const next = {
        ...result.state,
        lastExtractedIndex: Math.max(state.lastExtractedIndex, end),
        lastRunAt: nowIso(),
        lastError: '',
    };
    return {
        state: next,
        cards: result.added,
        worldUpdates: trackWorld && parsed?.world ? {
            facts: parsed.world.facts,
            conditions: Array.isArray(parsed.world.conditions) ? parsed.world.conditions.slice(0, 3) : [],
        } : null,
        merged: result.merged,
        warnings,
        droppedKinds: [...new Set(result.droppedKinds || [])],
        raw: '',
    };
}

export function nextWindow(context, state, settings) {
    const length = Array.isArray(context?.chat) ? context.chat.length : 0;
    const tail = Math.max(0, safeInt(settings?.recentTurns, 0));
    const end = Math.max(-1, length - 1 - tail);
    const from = Math.max(0, safeInt(state?.lastExtractedIndex, -1) + 1);
    if (from > end) return null;
    const size = Math.max(4, safeInt(settings?.batchSize, 12));
    return { from, to: Math.min(end, from + size - 1) };
}

export function arcMessagesFor({ chat, state, from, to }) {
    return buildArcMessages({ chat, from, to, cards: state.cards || [] });
}

export async function runArc({ transport, profileId, context, state, from, to, maxTokens = 1600, signal = null, disabledKinds = [] }) {
    const chat = Array.isArray(context?.chat) ? context.chat : [];
    const start = Math.max(0, safeInt(from, 0));
    const end = Math.min(chat.length - 1, safeInt(to, chat.length - 1));
    if (start > end) return { state, arc: null };
    const messages = arcMessagesFor({ chat, state, from: start, to: end });
    const parsed = await requestJson({
        transport, profileId, messages, maxTokens, signal, kind: 'arc',
        shape: value => value && typeof value === 'object' && safeStr(value.text) ? [value] : [],
    });
    const text = truncate(safeStr(parsed?.text ?? parsed?.summary), 1800);
    if (!text) throw new Error('The chapter recap was empty.');
    const cards = (state.cards || []).filter(card => card.from >= start && card.to <= end && card.audience !== 'private'
        && isKindEnabled(card.kind, disabledKinds));
    const arc = normalizeArc({
        title: safeStr(parsed?.title) || `Chapter ${(state.arcs?.length || 0) + 1}`,
        text,
        from: start,
        to: end,
        cardIds: cards.map(card => card.id),
        characters: Array.isArray(parsed?.characters) ? parsed.characters : [],
        tokens: estimateTokens(text),
        review: 'auto',
    });
    const added = addArc(state, arc);
    return {
        state: {
            ...added.state,
            lastArcIndex: Math.max(safeInt(state.lastArcIndex, -1), end),
            lastRunAt: nowIso(),
            lastError: '',
        },
        arc,
    };
}

// Re-summarizes the exact range a tombstone covers, using the current card set.
// The cursors are untouched: the range was already read, this only rebuilds its recap.
export async function regenerateChapter({ transport, profileId, context, state, id, maxTokens = 1600, signal = null, disabledKinds = [] }) {
    const tombstone = (state?.arcs || []).find(item => item.id === id);
    if (!tombstone) return { ok: false, error: 'Chapter not found.' };
    if (!tombstone.deleted) return { ok: false, error: 'Chapter is not deleted.' };
    const from = Math.max(0, safeInt(tombstone.from, 0));
    const to = Math.max(from, safeInt(tombstone.to, from));
    const messages = arcMessagesFor({ chat: context?.chat, state, from, to });
    const parsed = await requestJson({
        transport, profileId, messages, maxTokens, signal, kind: 'arc',
        shape: value => value && typeof value === 'object' && safeStr(value.text) ? [value] : [],
    });
    const text = truncate(safeStr(parsed?.text ?? parsed?.summary), 1800);
    if (!text) throw new Error('The chapter recap was empty.');
    const cards = (state.cards || []).filter(card => card.from >= from && card.to <= to && card.audience !== 'private'
        && isKindEnabled(card.kind, disabledKinds));
    const result = regenerateArc(state, id, {
        title: safeStr(parsed?.title) || tombstone.deletedTitle || `Chapter ${from + 1}`,
        text,
        cardIds: cards.map(card => card.id),
        characters: Array.isArray(parsed?.characters) ? parsed.characters : [],
        tokens: estimateTokens(text),
    });
    if (!result.ok) return result;
    return {
        ok: true,
        arc: result.arc,
        state: { ...state, arcs: state.arcs, lastRunAt: nowIso(), lastError: '' },
    };
}

export function arcWindow(state, context, settings) {
    const length = Array.isArray(context?.chat) ? context.chat.length : 0;
    const from = Math.max(0, safeInt(state?.lastArcIndex, -1) + 1);
    const to = Math.min(length - 1, safeInt(state?.lastExtractedIndex, -1));
    if (from > to) return null;
    const size = Math.max(4, safeInt(settings?.arcEvery, 12));
    if (to - from + 1 < size) return null;
    return { from, to: from + size - 1 };
}

export function extractionAvailable(context, state, settings) {
    return !!nextWindow(context, state, settings) && settings?.enabled !== false;
}
