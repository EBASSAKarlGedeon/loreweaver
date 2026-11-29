import { displayName } from './entities.js';
import { safeInt, safeStr, truncate } from './util.js';
import { lifeTracker } from './trackers.js';

export const DEATH_SYSTEM = `You are the Wayfarer, closing a thread. Write one short death scene in the voice of the campaign.

Rules:
- Stay inside the fiction. Do not mention hit points, trackers, checks, dice, levels, stats, or any game term.
- Do not offer a menu, a revival, or an explanation of the interface.
- Honour the cause and the place. End on a concrete image, not a summary.
- Keep it under 180 words. Return prose only, no JSON, no markdown fence, no title.
`;

export function normalizeDeath(raw) {
    if (!raw || typeof raw !== 'object') return null;
    return {
        atSeq: Math.max(0, safeInt(raw.atSeq, 0)),
        messageIndex: Number.isFinite(Number(raw.messageIndex)) ? Number(raw.messageIndex) : -1,
        key: safeStr(raw.key || 'hp', 40),
        label: safeStr(raw.label || 'Life', 24),
        cause: safeStr(raw.cause || 'The thread ends here.', 240),
        scene: safeStr(raw.scene || '', 2400),
        sceneError: safeStr(raw.sceneError || '', 300),
        at: safeStr(raw.at || '', 40),
    };
}

export function deathFromState(state, entity = state?.hero, { messageIndex = -1, cause = '' } = {}) {
    const life = lifeTracker(state, entity);
    if (!life?.dead) return null;
    return {
        atSeq: Math.max(0, safeInt(state?.seq, 0)),
        messageIndex,
        key: life.key,
        label: life.label,
        cause: safeStr(cause || `${life.label} was exhausted.`, 240),
        scene: '',
        sceneError: '',
        at: new Date().toISOString(),
    };
}

export function recentLines(chat, endIndex, limit = 8) {
    const messages = Array.isArray(chat) ? chat : [];
    const end = Math.min(Number.isFinite(Number(endIndex)) ? Number(endIndex) : messages.length - 1, messages.length - 1);
    const start = Math.max(0, end - limit + 1);
    const lines = [];
    for (let i = start; i <= end; i++) {
        const message = messages[i];
        if (!message || message.is_system) continue;
        const speaker = message.is_user ? 'PLAYER' : (message.name || 'NARRATOR');
        const text = truncate(message.mes ?? message.content ?? '', 900);
        if (text) lines.push(`[${i}] ${speaker}: ${text}`);
    }
    return lines.join('\n\n');
}

export function buildDeathMessages(state, chat, messageIndex) {
    const death = state?.death || {};
    const hero = state?.hero;
    const scene = state?.scene || {};
    const threads = (state?.threads || []).filter(thread => thread.status === 'open').slice(0, 8).map(thread => thread.title);
    const user = [
        `CHARACTER: ${displayName(hero)} (${hero?.tier || 'Unranked'})`,
        `PLACE: ${[scene.location, scene.region].filter(Boolean).join(', ') || 'unmapped'}`,
        `TIME: ${[scene.time, scene.weather].filter(Boolean).join(' · ') || `day ${scene.day || 1}`}`,
        `CAUSE: ${death.cause || 'the last blow'}`,
        threads.length ? `OPEN THREADS: ${threads.join(' · ')}` : '',
        'RECENT TURNS:',
        recentLines(chat, messageIndex),
        'Write the ending now. Prose only.',
    ].filter(Boolean).join('\n\n');
    return [
        { role: 'system', content: DEATH_SYSTEM },
        { role: 'user', content: user },
    ];
}
