// The Chronicle is prose memory, not state. It records what a run of turns
// felt like, so the model can orient itself without re-reading the chat.
// It is derived: every write lands in a turn snapshot and can be rewound.

import { asArray, clamp, dedupeStrings, nowIso, safeStr, truncate, uid } from './util.js';
import { displayName, findEntity } from './entities.js';
import { extractContent, parseDirectorJson } from './director.js';

export const CHRONICLE_EVERY = 6;
export const CHRONICLE_MIN_GAP = 2;
export const SCENE_LIMIT = 80;
export const CHAPTER_LIMIT = 24;
export const CHAPTER_SCENES = 6;
export const SCENE_SUMMARY_LIMIT = 900;
export const CHAPTER_SUMMARY_LIMIT = 1400;

// A chronicle is read back to the prose model. If the chronicler slips game
// language into a summary, the recap would teach the narrator to do the same.
const MECHANIC = /\b(hp|mp|xp|d20|d100|dc)\b|\b\d+\s*(hp|mp|xp|damage|coins?|gold)\b|\b(hit points?|experience points?|tracker|dice roll|ability check)\b/i;

export function proseOnly(text) {
    return !!text && !MECHANIC.test(String(text));
}

export function defaultChronicle() {
    return { scenes: [], chapters: [], lastSeq: 0, dirty: false, lastError: '', lastAt: null };
}

function normalizeParticipant(state, value) {
    const name = safeStr(typeof value === 'string' ? value : value?.name, 120);
    if (!name) return null;
    const entity = findEntity(state, name);
    return { id: entity?.id || '', name: entity ? displayName(entity) : name };
}

export function normalizeChronicle(raw) {
    const base = defaultChronicle();
    if (!raw || typeof raw !== 'object') return base;
    const chronicle = { ...base, ...raw };
    chronicle.scenes = asArray(raw.scenes).slice(-SCENE_LIMIT).map(scene => ({
        id: safeStr(scene?.id || uid('scene'), 60),
        title: safeStr(scene?.title || 'Untitled scene', 120),
        summary: safeStr(scene?.summary || '', SCENE_SUMMARY_LIMIT),
        location: safeStr(scene?.location || '', 120),
        participants: asArray(scene?.participants).map(p => ({
            id: safeStr(p?.id, 60),
            name: safeStr(p?.name || p, 120),
        })).filter(p => p.name).slice(0, 16),
        openedSeq: Math.max(0, Math.round(Number(scene?.openedSeq) || 0)),
        closedSeq: Math.max(0, Math.round(Number(scene?.closedSeq) || 0)),
        sourceFrom: Math.max(0, Math.round(Number(scene?.sourceFrom) || 0)),
        sourceTo: Math.max(0, Math.round(Number(scene?.sourceTo) || 0)),
        at: safeStr(scene?.at || nowIso(), 40),
    })).filter(scene => proseOnly(scene.summary));
    chronicle.chapters = asArray(raw.chapters).slice(-CHAPTER_LIMIT).map(chapter => ({
        id: safeStr(chapter?.id || uid('chapter'), 60),
        title: safeStr(chapter?.title || 'Untitled chapter', 120),
        summary: safeStr(chapter?.summary || '', CHAPTER_SUMMARY_LIMIT),
        fromSeq: Math.max(0, Math.round(Number(chapter?.fromSeq) || 0)),
        toSeq: Math.max(0, Math.round(Number(chapter?.toSeq) || 0)),
        sceneIds: dedupeStrings(asArray(chapter?.sceneIds)).slice(0, CHAPTER_SCENES),
        at: safeStr(chapter?.at || nowIso(), 40),
    })).filter(chapter => proseOnly(chapter.summary));
    chronicle.lastSeq = Math.max(0, Math.round(Number(raw.lastSeq) || 0));
    chronicle.dirty = raw.dirty === true;
    chronicle.lastError = safeStr(raw.lastError || '', 800);
    chronicle.lastAt = raw.lastAt ? safeStr(raw.lastAt, 40) : null;
    return chronicle;
}

export function chronicleDue(state, { every = CHRONICLE_EVERY } = {}) {
    if (!state?.active) return false;
    const chronicle = state.chronicle || defaultChronicle();
    const gapTarget = clamp(Math.round(Number(every) || CHRONICLE_EVERY), 3, 12);
    const last = chronicle.scenes[chronicle.scenes.length - 1];
    const seq = Math.max(0, Math.round(Number(state.seq) || 0));
    if (!last) return seq >= Math.min(3, gapTarget);
    const gap = seq - (Number(last.closedSeq) || 0);
    if (chronicle.dirty && gap >= 1) return true;
    if (gap >= gapTarget) return true;
    const moved = last.location && state.scene?.location && last.location !== state.scene.location;
    return moved && gap >= CHRONICLE_MIN_GAP;
}

export function chapterReady(chronicle) {
    const count = asArray(chronicle?.scenes).length;
    return count > 0 && (count + 1) % CHAPTER_SCENES === 0;
}

export function sceneSlice(state, chat, messageIndex) {
    const messages = asArray(chat);
    const end = Math.min(Math.max(0, Math.round(Number(messageIndex) || 0)), messages.length - 1);
    const chronicle = state?.chronicle || defaultChronicle();
    const last = chronicle.scenes[chronicle.scenes.length - 1];
    const lastTo = Number(last?.sourceTo);
    const start = last
        ? (Number.isFinite(lastTo) ? Math.max(0, Math.min(lastTo + 1, end)) : 0)
        : Math.max(0, end - 7);
    const lines = [];
    for (let i = start; i <= end; i++) {
        const message = messages[i];
        if (!message || message.is_system) continue;
        const text = truncate(message.mes || message.content || '', 700);
        if (!text) continue;
        const who = message.is_user ? (state?.hero ? displayName(state.hero) : 'Player') : safeStr(message.name || 'Narrator', 80);
        lines.push(who + ': ' + text);
    }
    return { from: start, to: end, lines, empty: lines.length === 0 };
}

export function buildChroniclerMessages(state, chat, messageIndex, { chapter = false } = {}) {
    const slice = sceneSlice(state, chat, messageIndex);
    const chronicle = state?.chronicle || defaultChronicle();
    const previous = chronicle.scenes.slice(-4);
    const scene = state?.scene || {};
    const present = (state?.present || []).map(id => id === state?.hero?.id ? state.hero : state?.cast?.[id]).filter(Boolean).map(displayName);
    const threads = (state?.threads || []).filter(thread => thread.status === 'open').slice(0, 8).map(thread => thread.title);
    const chapterShape = chapter ? ',"chapter":{"title":"...","summary":"..."}' : '';
    const system = [
        'You are the Wayfarer chronicler. You compress a campaign transcript into a scene card.',
        'You do not write new events, dialogue, numbers, mechanics, or predictions. You only summarize what the transcript establishes.',
        'Never mention hit points, trackers, dice, checks, XP, levels, stats, prompts, or the interface.',
        'Return one JSON object, no markdown: {"scene":{"title":"...","summary":"...","location":"...","participants":["name"]}' + chapterShape + '}.',
        'The title is a short evocative name for the scene. The summary is two to four sentences of prose in past tense.',
        'Participants are only people who appear or act in this scene, by the name the transcript uses.',
        'If the transcript has no story content, return an empty summary rather than inventing one.',
        chapter ? 'This scene closes a chapter of ' + CHAPTER_SCENES + ' scenes. Add a chapter title and a four-to-six sentence summary of the whole chapter.' : 'Do not add a chapter object.',
    ].join(' ');
    const user = [
        'CAMPAIGN: ' + safeStr(state?.title || 'untitled', 160),
        'PLACE: ' + ([scene.location, scene.region].filter(Boolean).join(', ') || 'unmapped'),
        'TIME: ' + ([scene.time, scene.weather].filter(Boolean).join(' · ') || ('day ' + (scene.day || 1))),
        present.length ? 'PRESENT: ' + present.join(', ') : '',
        threads.length ? 'OPEN THREADS: ' + threads.join(' · ') : '',
        previous.length ? 'PREVIOUS SCENES:\n' + previous.map(function (item) { return '- ' + item.title + ' (' + (item.location || 'unknown') + '): ' + truncate(item.summary, 300); }).join('\n') : '',
        'NEW TRANSCRIPT:\n' + (slice.lines.join('\n') || '(no new lines)'),
        'Write the scene card now.',
    ].filter(Boolean).join('\n\n');
    return [
        { role: 'system', content: system },
        { role: 'user', content: user },
    ];
}

function normalizeScene(state, raw, fallback) {
    if (!raw || typeof raw !== 'object') return null;
    const summary = safeStr(raw.summary || raw.text || '', SCENE_SUMMARY_LIMIT);
    if (!summary || !proseOnly(summary)) return null;
    const title = safeStr(raw.title || '', 120) || 'Untitled scene';
    const location = safeStr(raw.location || state?.scene?.location || '', 120);
    const participants = asArray(raw.participants)
        .map(value => normalizeParticipant(state, value))
        .filter(Boolean)
        .slice(0, 16);
    return {
        id: uid('scene'),
        title,
        summary,
        location,
        participants,
        openedSeq: 0,
        closedSeq: 0,
        sourceFrom: fallback.from,
        sourceTo: fallback.to,
        at: nowIso(),
    };
}

function normalizeChapter(raw, state, sceneIds) {
    if (!raw || typeof raw !== 'object') return null;
    const summary = safeStr(raw.summary || '', CHAPTER_SUMMARY_LIMIT);
    if (!summary || !proseOnly(summary)) return null;
    return {
        id: uid('chapter'),
        title: safeStr(raw.title || '', 120) || 'Untitled chapter',
        summary,
        fromSeq: state?.chronicle?.scenes?.slice(-CHAPTER_SCENES)[0]?.openedSeq || 0,
        toSeq: state?.chronicle?.scenes?.slice(-1)[0]?.closedSeq || 0,
        sceneIds,
        at: nowIso(),
    };
}

export async function runChronicler({ transport, profileId, state, chat, messageIndex, chapter = false, maxTokens = 900 }) {
    if (typeof transport !== 'function') throw new Error('Chronicler transport is missing.');
    if (!profileId) throw new Error('No chronicler profile is available.');
    const slice = sceneSlice(state, chat, messageIndex);
    if (slice.empty) throw new Error('There is no new transcript to chronicle.');
    const response = await transport(profileId, buildChroniclerMessages(state, chat, messageIndex, { chapter }), maxTokens);
    const parsed = parseDirectorJson(extractContent(response));
    const scene = normalizeScene(state, parsed?.scene || parsed, slice);
    if (!scene) throw new Error('Chronicler returned no scene summary.');
    const sceneIds = state?.chronicle?.scenes?.slice(-(CHAPTER_SCENES - 1)).map(item => item.id) || [];
    const chapterData = chapter ? normalizeChapter(parsed?.chapter, state, sceneIds) : null;
    return { scene, chapter: chapterData, raw: parsed };
}

export function applyChronicle(state, result, { seq = 0, from = 0, to = 0 } = {}) {
    if (!state || !result?.scene?.summary) return null;
    if (!state.chronicle) state.chronicle = defaultChronicle();
    const chronicle = state.chronicle;
    const last = chronicle.scenes[chronicle.scenes.length - 1];
    if (last && last.summary === result.scene.summary && last.sourceTo === to) return null;
    const scene = {
        ...result.scene,
        openedSeq: last ? Math.max(last.closedSeq + 1, 1) : Math.max(1, Math.round(Number(seq) || 1) - 2),
        closedSeq: Math.max(Math.round(Number(seq) || 0), last?.closedSeq || 0),
        sourceFrom: Math.max(0, Math.round(Number(from ?? result.scene.sourceFrom) || 0)),
        sourceTo: Math.max(0, Math.round(Number(to ?? result.scene.sourceTo) || 0)),
    };
    chronicle.scenes.push(scene);
    chronicle.scenes = chronicle.scenes.slice(-SCENE_LIMIT);
    if (result.chapter?.summary) {
        const sceneIds = chronicle.scenes.slice(-CHAPTER_SCENES).map(item => item.id);
        const first = chronicle.scenes[Math.max(0, chronicle.scenes.length - CHAPTER_SCENES)];
        chronicle.chapters.push({ ...result.chapter, sceneIds, fromSeq: first?.openedSeq || scene.openedSeq, toSeq: scene.closedSeq });
        chronicle.chapters = chronicle.chapters.slice(-CHAPTER_LIMIT);
    }
    chronicle.lastSeq = Math.max(chronicle.lastSeq || 0, scene.closedSeq);
    chronicle.dirty = false;
    chronicle.lastError = '';
    chronicle.lastAt = nowIso();
    return scene;
}

export function markChronicleDirty(state, error = '') {
    if (!state) return;
    if (!state.chronicle) state.chronicle = defaultChronicle();
    state.chronicle.dirty = true;
    state.chronicle.lastError = safeStr(error, 800);
    state.chronicle.lastAt = nowIso();
}
