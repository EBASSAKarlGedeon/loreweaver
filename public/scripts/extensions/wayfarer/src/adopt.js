import { OP_LIMIT } from './constants.js';
import { applyOps } from './ops.js';
import { normalizeState } from './schema.js';
import { extractContent, parseDirectorJson, validateDirectorResult } from './director.js';
import { truncate } from './util.js';

export const ADOPTION_SYSTEM = `You are the Wayfarer director initialising a campaign from an existing chat transcript.
You do not write prose. Read the transcript slice and return one JSON object that reconstructs the state the chat has already established.

Return exactly this JSON shape, no markdown:
{"scene":{"location":"","region":"","time":"","weather":"","situation":""},"ops":[],"summary":"what this chat has established"}

Use the same op vocabulary as a normal turn. Every op is an object whose first key is "op"; do not use tag, type, or action.
For adoption:
- cast.meet for every character who actually appeared or acted, even when the transcript already gives their name.
- name.grant only when the transcript contains a naming act; in a ritual world, include "ritual": true and the evidence.
- memory.add for durable facts the hero witnessed, with witnesses.
- thread.open for unresolved promises, threats, mysteries, bonds, or debts.
- map.pin only for places the transcript actually locates.
- Do not invent numbers, tiers, names, or relationships that are not in the text.
- Maximum ${OP_LIMIT} ops.
- If a value is unknown, leave it out. Unknown stays unknown.
- Keep strings under 400 characters.`;

export function sliceForAdoption(chat, { limit = 30, from = null } = {}) {
    const messages = Array.isArray(chat) ? chat : [];
    const end = messages.length - 1;
    if (end < 0) return { lines: '', from: 0, to: -1 };
    const start = from !== null ? Math.max(0, from) : Math.max(0, end - limit + 1);
    const lines = [];
    for (let i = start; i <= end; i++) {
        const message = messages[i];
        if (!message || message.is_system) continue;
        const speaker = message.is_user ? 'PLAYER' : (message.name || 'NARRATOR');
        const text = truncate(message.mes ?? message.content ?? '', 1200);
        if (text) lines.push(`[${i}] ${speaker}: ${text}`);
    }
    return { lines: lines.join('\n\n'), from: start, to: end };
}

export function buildAdoptionMessages(state, chat, options = {}) {
    const slice = sliceForAdoption(chat, options);
    const user = [
        `WORLD: ${state.world?.name || 'unnamed'} (template: ${state.world?.template || 'tier'}${state.world?.ritualRequired ? ', ritual naming required' : ''})`,
        `EXISTING STATE (may be empty): ${JSON.stringify({ scene: state.scene, hero: state.hero, cast: Object.values(state.cast || {}).map(e => ({ id: e.id, name: e.name, designation: e.designation })) })}`,
        'TRANSCRIPT SLICE:',
        slice.lines || '(empty)',
        'Initialise the state. Return only the JSON object.',
    ].join('\n\n');
    return {
        messages: [
            { role: 'system', content: ADOPTION_SYSTEM },
            { role: 'user', content: user },
        ],
        slice,
    };
}

export async function runAdoption({ transport, profileId, state, chat, limit = 30, from = null, maxTokens = 4096, signal = null, replace = false }) {
    if (typeof transport !== 'function') throw new Error('Director transport is not available');
    if (!profileId) throw new Error('No director profile selected');
    // In replacement mode the old transcript-derived records must not be
    // fed back to the director, or it can merge stale cast into the fresh
    // reconstruction. Keep the world and hero sheet, drop the old scene and
    // cast from the prompt.
    const promptState = replace ? { ...state, scene: {}, cast: {} } : state;
    const { messages, slice } = buildAdoptionMessages(promptState, chat, { limit, from });
    const response = await transport(profileId, messages, maxTokens, { signal });
    const text = typeof response === 'string' ? response : extractContent(response);
    const parsed = parseDirectorJson(text);
    const result = validateDirectorResult(parsed);
    const next = normalizeState(structuredClone(state));
    if (replace) {
        // Adoption and timeline rebuild are review-first replacements, not
        // merges. Keep the campaign title, world and hero sheet; clear the
        // transcript-derived history so stale cast, threads and memories do
        // not survive a reconstruction.
        next.cast = {};
        next.present = [next.hero.id];
        next.scene = { location: '', region: '', time: '', day: 1, weather: '', situation: '' };
        next.map = { pins: [], regions: [] };
        next.threads = [];
        next.memory = [];
        next.journal = [];
        next.proposals = [];
        next.seq = 1;
        next.lastMessageIndex = -1;
        next.timelineDirty = false;
        next.director = { lastError: '', lastAt: null, lastSummary: '', mode: 'adoption' };
    }
    next.active = true;
    if (result.scene && typeof result.scene === 'object') {
        for (const key of ['location', 'region', 'time', 'weather', 'situation']) {
            if (result.scene[key] !== undefined) next.scene[key] = String(result.scene[key]).slice(0, 240);
        }
        if (result.scene.day !== undefined) next.scene.day = Math.max(1, Math.round(Number(result.scene.day) || 1));
    }
    const applied = applyOps(next, result.ops, {
        seq: Math.max(1, next.seq),
        maxMemory: 12,
        source: 'adoption',
        // Adoption is review-first: the player sees the reconstruction before
        // applying it, so the transcript slice itself is the evidence. These are
        // still director memories, not player-written notes.
        allowNoEvidence: true,
    });
    next.seq = Math.max(1, next.seq);
    next.lastMessageIndex = slice.to;
    next.timelineDirty = false;
    next.adoption = {
        mode: 'raw-chat',
        at: new Date().toISOString(),
        from: slice.from,
        to: slice.to,
        summary: result.summary,
        ops: applied.applied.length,
    };
    next.journal.push({
        seq: next.seq,
        at: new Date().toISOString(),
        messageIndex: slice.to,
        summary: result.summary || 'Chat adopted from transcript.',
        ops: applied.chips.map(chip => ({ op: chip.kind, label: chip.label })),
        error: applied.errors.join('; '),
        mode: 'adoption',
    });
    return {
        state: next,
        summary: result.summary,
        warnings: [...result.warnings, ...applied.warnings, ...applied.errors],
        counts: adoptionCounts(state, next),
        slice,
    };
}

export function adoptionCounts(before, after) {
    const count = (value) => Object.keys(value || {}).length;
    const openThreads = (state) => (state.threads || []).filter(t => t.status === 'open').length;
    const memories = (state) => (state.memory || []).filter(m => !m.archived).length;
    return [
        { label: 'cast', value: Math.max(0, count(after.cast) - count(before.cast)) },
        { label: 'open threads', value: Math.max(0, openThreads(after) - openThreads(before)) },
        { label: 'memories', value: Math.max(0, memories(after) - memories(before)) },
        { label: 'places', value: Math.max(0, (after.map?.pins || []).length - (before.map?.pins || []).length) },
    ];
}
