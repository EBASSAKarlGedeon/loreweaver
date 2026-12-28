// Also used by the server when building an offline copy. Never parse card HTML in a live DOM.
export const fields = {
    creator_notes: "Creator's Notes", description: 'Description', personality: 'Personality',
    scenario: 'Scenario', first_mes: 'First message', alternate_greetings: 'Alternate greetings',
    group_only_greetings: 'Group greetings', mes_example: 'Example messages',
    character_book: 'Character lorebook', other: 'Other card fields',
};

export function imageUrl(value) {
    try {
        const url = new URL(value.replace(/&amp;|&#38;/gi, '&'));
        // Card instructions sometimes show a filename placeholder after this prefix.
        if (url.hostname === 'files.catbox.moe' && url.pathname === '/') return;
        if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
            url.hash = '';
            return url.href;
        }
    } catch { /* Invalid or local URL */ }
}

// Only change image destinations. A hyperlink or plain text with the same URL stays intact.
export function mapImages(text, resolve) {
    function replace(raw, css = false) {
        const url = imageUrl(raw);
        return (url && resolve(url, css)) || raw;
    }
    return text.replace(/<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, tag =>
        tag.replace(/(\s(?:src|srcset)\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/gi, (_, prefix, value) => {
            const quote = /^["']/.test(value) ? value[0] : '';
            const raw = quote ? value.slice(1, -1) : value;
            const mapped = /srcset/i.test(prefix)
                ? raw.replace(/https?:\/\/[^\s,]+/gi, src => replace(src))
                : replace(raw.trim());
            return prefix + quote + mapped + quote;
        }))
        .replace(/(!\[[^\]\n]*\]\(\s*<?)(https?:\/\/(?:[^\s<>()]|\([^()\s]*\))+)/gi,
            (_, prefix, url) => prefix + replace(url))
        .replace(/(\burl\(\s*["']?)(https?:\/\/[^"')\s]+)(?=["']?\s*\))/gi,
            (_, prefix, url) => prefix + replace(url, true));
}

export function visitCard(card, resolve) {
    function visit(value, field) {
        if (typeof value === 'string') {
            return mapImages(value, (url, css) => resolve(url, field, css));
        }
        if (value && typeof value === 'object') {
            for (const key of Object.keys(value)) value[key] = visit(value[key], field);
        }
        return value;
    }
    for (const key of Object.keys(card)) {
        if (key === 'data' && card.data) {
            visitCard(card.data, resolve);
        } else if (!['chat', 'json_data', 'avatar', 'chats'].includes(key)) {
            const field = key === 'creatorcomment' ? 'creator_notes' : key;
            card[key] = visit(card[key], Object.hasOwn(fields, field) ? field : 'other');
        }
    }
}

export const archive = {};

export function substituteArchivedImages(html, avatar) {
    return archive.render?.(html, avatar) ?? html;
}
