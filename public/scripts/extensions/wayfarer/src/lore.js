import { asArray, dedupeStrings, safeStr, truncate } from './util.js';

export const LORE_LIMIT = 6;
export const LORE_CHAR_LIMIT = 1400;
export const LORE_TEXT_LIMIT = 600;

function hashString(value) {
    let hash = 2166136261;
    const text = String(value || '');
    for (let index = 0; index < text.length; index++) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

function bool(value) {
    return value === true || value === 'true' || value === 1 || value === '1';
}

function keysOf(value) {
    const values = Array.isArray(value) ? value : [value];
    return dedupeStrings(values.flatMap(item => String(item || '').split(','))).map(item => safeStr(item, 80)).filter(Boolean).slice(0, 24);
}

export function normalizeLoreEntry(raw, index = 0) {
    const text = safeStr(raw?.text || raw?.content, LORE_TEXT_LIMIT);
    const keys = keysOf(raw?.keys || raw?.key);
    const title = safeStr(raw?.title || raw?.comment || keys[0] || 'Lore', 120);
    return {
        id: safeStr(raw?.id || raw?.uid || 'lore_' + index, 80),
        title,
        text,
        keys,
        secondary: keysOf(raw?.secondary || raw?.keysecondary),
        constant: bool(raw?.constant),
        disabled: bool(raw?.disable) || bool(raw?.disabled),
        selective: bool(raw?.selective),
        order: Math.max(0, Math.round(Number(raw?.order) || 0)),
        probability: Number.isFinite(Number(raw?.probability)) ? Math.max(0, Math.min(100, Math.round(Number(raw.probability)))) : 100,
        useProbability: bool(raw?.useProbability),
        source: safeStr(raw?.source || raw?.world || raw?.book, 120),
    };
}

export function normalizeLore(raw) {
    return {
        entries: asArray(raw?.entries).slice(0, 12).map(normalizeLoreEntry).filter(entry => entry.text),
        seq: Math.max(0, Math.round(Number(raw?.seq) || 0)),
        at: safeStr(raw?.at, 40),
    };
}

function hasKey(text, key) {
    const needle = safeStr(key, 80).toLowerCase();
    if (!needle) return false;
    if (needle.length > 2 && /^[a-z0-9 _-]+$/i.test(needle)) {
        const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp('(^|[^a-z0-9])' + escaped + '([^a-z0-9]|$)', 'i').test(text);
    }
    return text.includes(needle);
}

export function entryActive(entry, query, { seq = 0 } = {}) {
    if (!entry || !entry.text || entry.disabled) return false;
    if (entry.constant) return true;
    if (!entry.keys.length) return false;
    const text = String(query || '').toLowerCase();
    if (!entry.keys.some(key => hasKey(text, key))) return false;
    if (entry.selective && entry.secondary.length && !entry.secondary.some(key => hasKey(text, key))) return false;
    if (entry.useProbability && entry.probability < 100) {
        const roll = hashString(entry.id + '|' + seq) % 100;
        if (roll >= entry.probability) return false;
    }
    return true;
}

export function selectLore(state, entries, { transcript = '', limit = LORE_LIMIT, seq = 0 } = {}) {
    const max = Math.max(0, Math.min(8, Math.round(Number(limit) || 0)));
    if (!max) return [];
    const scene = state?.scene || {};
    const action = (state?.pendingAction?.names || []).join(' ');
    const query = [transcript, scene.location, scene.region, scene.situation, action].filter(Boolean).join('\n').toLowerCase();
    const normalized = asArray(entries).map(normalizeLoreEntry).sort((a, b) => Number(b.constant) - Number(a.constant) || b.order - a.order || a.title.localeCompare(b.title));
    const selected = [];
    let used = 0;
    for (const entry of normalized) {
        if (!entryActive(entry, query, { seq })) continue;
        const line = '- ' + entry.title + ': ' + truncate(entry.text, LORE_TEXT_LIMIT);
        if (used + line.length + 1 > LORE_CHAR_LIMIT && selected.length) break;
        selected.push(entry);
        used += line.length + 1;
        if (selected.length >= max) break;
    }
    return selected;
}

export function loreLines(state) {
    const entries = state?.lore?.entries || [];
    if (!entries.length) return [];
    return ['LORE (setting reference; the scene and sheet override it):', ...entries.slice(0, LORE_LIMIT).map(entry => '- ' + entry.title + ': ' + truncate(entry.text, LORE_TEXT_LIMIT))];
}

export function loreSummary(state) {
    const entries = state?.lore?.entries || [];
    return { count: entries.length, seq: state?.lore?.seq || 0, at: state?.lore?.at || '', sources: dedupeStrings(entries.map(entry => entry.source).filter(Boolean)).slice(0, 6) };
}
