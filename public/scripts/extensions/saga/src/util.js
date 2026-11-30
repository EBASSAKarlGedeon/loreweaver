// Small, dependency-free helpers shared by Saga modules.

const STOPWORDS = new Set([
    'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'but', 'by', 'for', 'from',
    'had', 'has', 'have', 'he', 'her', 'hers', 'him', 'his', 'i', 'if', 'in', 'into',
    'is', 'it', 'its', 'me', 'my', 'of', 'on', 'or', 'our', 'ours', 'she', 'so', 'that',
    'the', 'their', 'theirs', 'them', 'then', 'there', 'these', 'they', 'this', 'those',
    'to', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'who', 'why', 'will',
    'with', 'you', 'your', 'yours', 'not', 'no', 'do', 'does', 'did', 'just', 'very',
]);

export function estimateTokens(text) {
    const value = String(text ?? '');
    if (!value) return 0;
    return Math.ceil(value.length / 4);
}

export function nowIso() {
    return new Date().toISOString();
}

export function clamp(value, min, max) {
    const n = Number(value);
    if (!Number.isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
}

export function safeStr(value, fallback = '') {
    return typeof value === 'string' ? value.trim() : fallback;
}

export function safeInt(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

export function uid(prefix = 'm') {
    const time = Date.now().toString(36);
    const rand = Math.random().toString(36).slice(2, 8);
    return `${prefix}_${time}_${rand}`;
}

export function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function debounce(fn, wait = 250) {
    let timer = null;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => fn(...args), wait);
    };
}

export function normalizeText(value) {
    return String(value ?? '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s']/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export function tokenize(value) {
    const raw = normalizeText(value).match(/[\p{L}\p{N}']+/gu) || [];
    const out = [];
    for (const token of raw) {
        if (token.length < 2 || STOPWORDS.has(token)) continue;
        // CJK runs become one token under \p{L}; split them so retrieval still works.
        if (token.length > 4 && /[\u3400-\u9fff]/u.test(token)) {
            for (const char of token) {
                if (!STOPWORDS.has(char)) out.push(char);
            }
        } else {
            out.push(token);
        }
    }
    return out;
}

export function jaccard(a, b) {
    const left = new Set(a);
    const right = new Set(b);
    if (!left.size && !right.size) return 1;
    if (!left.size || !right.size) return 0;
    let intersection = 0;
    for (const item of left) {
        if (right.has(item)) intersection += 1;
    }
    return intersection / (left.size + right.size - intersection);
}

export function truncate(value, max = 160) {
    const text = String(value ?? '');
    if (text.length <= max) return text;
    return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

export function formatRange(from, to) {
    if (!Number.isFinite(from) || from < 0) return 'unscoped';
    if (!Number.isFinite(to)) return `message ${from + 1}`;
    if (from === to || !Number.isFinite(to)) return `message ${from + 1}`;
    return `messages ${from + 1}–${to + 1}`;
}

export function downloadJson(filename, data) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function readFileAsText(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(reader.error || new Error('Could not read file'));
        reader.readAsText(file);
    });
}
