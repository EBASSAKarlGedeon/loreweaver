export function uid(prefix = 'id') {
    const rand = Math.random().toString(36).slice(2, 10);
    return `${prefix}_${Date.now().toString(36)}${rand}`;
}

export function esc(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function clamp(value, min, max) {
    const n = Number(value);
    if (!Number.isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
}

export function safeInt(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.round(n) : fallback;
}

export function safeStr(value, limit = 2000) {
    return String(value ?? '').replace(/\u0000/g, '').trim().slice(0, limit);
}

export function asArray(value) {
    return Array.isArray(value) ? value : [];
}

export function truncate(value, limit = 600) {
    const text = String(value ?? '').trim();
    return text.length > limit ? text.slice(0, limit - 1) + '…' : text;
}

export function hashString(value) {
    let hash = 2166136261;
    const text = String(value ?? '');
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
}

export function debounce(fn, wait = 500) {
    let timer = null;
    const wrapped = (...args) => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
            timer = null;
            fn(...args);
        }, wait);
    };
    wrapped.cancel = () => {
        if (timer) clearTimeout(timer);
        timer = null;
    };
    wrapped.pending = () => !!timer;
    return wrapped;
}

export function estimateTokens(text) {
    return Math.ceil(String(text ?? '').length / 4);
}

export function nowIso() {
    return new Date().toISOString();
}

export function initials(name) {
    const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function resolveAssistantIndex(chat, index) {
    const messages = asArray(chat);
    const n = Number(index);
    if (Number.isInteger(n) && n >= 0 && n < messages.length) {
        const message = messages[n];
        if (message && !message.is_user && !message.is_system) return n;
    }
    for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i];
        if (message && !message.is_user && !message.is_system) return i;
    }
    return -1;
}

// A recap or durable fact is read back to the prose model. If game language
// slips into it, the recap would teach the narrator to do the same.
const MECHANIC = /\b(hp|mp|xp|d20|d100|dc)\b|\b\d+\s*(hp|mp|xp|damage|coins?|gold)\b|\b(hit points?|experience points?|tracker|dice roll|ability check)\b/i;

export function proseOnly(text) {
    return !!text && !MECHANIC.test(String(text));
}

export function dedupeStrings(values) {
    const seen = new Set();
    const out = [];
    for (const value of asArray(values)) {
        const text = safeStr(value, 160);
        const key = text.toLowerCase();
        if (!text || seen.has(key)) continue;
        seen.add(key);
        out.push(text);
    }
    return out;
}
