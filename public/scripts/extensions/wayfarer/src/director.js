import { OP_LIMIT } from './constants.js';
import { displayName } from './entities.js';
import { stateDigest } from './snapshot.js';
import { safeStr, truncate } from './util.js';

export const DIRECTOR_SYSTEM = `You are the Wayfarer director, a bookkeeper for a roleplay campaign.
You do not write prose, dialogue, or narration. You read the latest turn and return one JSON object that records what actually changed.

Return exactly this shape, no markdown, no commentary:
{"scene":{"location":"","region":"","time":"","weather":"","situation":"","advanceDay":false},"ops":[],"summary":"one or two sentences of what changed"}

Every op MUST include "evidence": a short verbatim quote from the transcript that justifies it. If you cannot quote it, do not emit the op.

Every entry in ops is an object whose first key is "op".
Allowed ops (use only these):
- {"op":"scene.set","location":"","time":"","weather":"","situation":"","day":1,"evidence":""}
- {"op":"hero.resource","key":"hp","delta":-3,"evidence":""} or {"op":"hero.resource","key":"hp","set":10,"evidence":""}
- {"op":"hero.tier","to":"Extra","evidence":""}
- {"op":"hero.level","delta":1,"evidence":""}
- {"op":"hero.xp","delta":25,"evidence":""} or {"op":"hero.xp","set":250,"xpMax":300,"evidence":""}
- {"op":"hero.stat","key":"might","delta":1,"evidence":""}
- {"op":"hero.ability","name":"","text":"","kind":"passive|active","stat":"","bonus":0,"costKey":"","costAmount":0,"evidence":""}
- {"op":"cast.ability","id":"","name":"","text":"","kind":"passive|active","stat":"","bonus":0,"costKey":"","costAmount":0,"evidence":""}
- {"op":"hero.condition","name":"","remove":false,"evidence":""}
- {"op":"name.grant","entity":"<id, name, alias, or designation>","name":"","aliases":[],"titles":[],"ritual":false,"being":"person|monster","evidence":""}
- {"op":"cast.meet","designation":"","name":"","kind":"npc|creature|faction","tier":"","notes":"","evidence":""}
- {"op":"cast.update","id":"","status":"","tier":"","level":1,"notes":"","evidence":""}
- {"op":"cast.resource","id":"","key":"hp","delta":-3,"evidence":""} or {"op":"cast.resource","id":"","key":"hp","set":10,"evidence":""}
- {"op":"cast.stat","id":"","key":"wits","delta":1,"evidence":""}
- {"op":"cast.leave","id":"","status":"absent","evidence":""}
- {"op":"cast.enter","id":"","evidence":""}
- {"op":"cast.beat","id":"","text":"","goal":"","evidence":""}
- {"op":"thread.open","title":"","kind":"quest|threat|mystery|bond|debt","evidence":""}
- {"op":"thread.resolve","id":"","evidence":""}
- {"op":"memory.add","text":"","kind":"fact|bond|debt|secret|place|loss","importance":2,"witnesses":[""],"owner":"","quote":"","evidence":""}
- {"op":"memory.archive","id":"","evidence":""}
- {"op":"fact.add","type":"world|character|relationship|place|item|faction|event|secret","text":"","importance":3,"durability":"permanent|long|scene","subjects":[""],"triggers":[""],"knownBy":[""],"supersedes":"","evidence":""}
- {"op":"fact.retire","id":"","reason":"","evidence":""}
- {"op":"map.pin","name":"","x":50,"y":50,"region":"","status":"known","notes":"","evidence":""}
- {"op":"map.move","id":"","x":50,"y":50,"evidence":""}

Hard rules:
- Record only what is established in the transcript. Do not invent names, places, stats, or relationships.
- A secret fact lists in knownBy only the people who actually learned it in this transcript. Omit knownBy for public facts.
- A cast.beat records only an off-screen action that the prose already states; never invent one. A goal is a current intention, not a completed event.
- Never rename a character because a title was used. Titles are separate from names.
- In a ritual world (world.ritualRequired), a monster's true name requires "ritual": true and evidence of the naming act. Otherwise leave it unnamed and use its designation.
- If a name already belongs to someone else, do not silently reuse it.
- Do not create a cast member who was only mentioned; they must appear or act.
- Use only tracker keys present in CURRENT STATE. Change an NPC with cast.resource/cast.stat; never invent a new tracker.
- Tracker ceilings and formulas are owned by the table. Never emit maxFormula or startFormula.
- An ability is passive (always part of the sheet) or active (invoked by the player, optionally costing a tracker). Award one only when the fiction grants it; never award the same ability twice.
- Prefer fewer, stronger ops. Maximum ${OP_LIMIT} ops.
- Keep every string under 400 characters. Keep the summary under 400 characters.
- The summary is continuity data, not prose. Do not put HP/MP, stamina, levels, exp, coins, tracker names, or any other game terms in it. Describe the fictional change.
- A memory.note is something a witness saw; importance 1 is passing, 3 is defining. Pin only a commitment the prose must not lose. Durable facts are truths a later scene must still honor: a promise, a secret, a place's rule, a relationship, an item's owner. Add at most two when the turn establishes one; do not restate sheet values, trackers, or what merely happened. To replace an active fact, put its id in supersedes. Retire a fact only when the fiction ends it. Never put game terms or numbers in a fact.
- If nothing changed, return {"scene":{},"ops":[],"summary":""}.
`;

export function buildTurnMessages(state, chat, messageIndex, { limit = 10 } = {}) {
    const transcript = recentTranscript(chat, messageIndex, limit);
    const user = [
        `WORLD: ${state.world?.name || 'unnamed'} (template: ${state.world?.template || 'tier'}${state.world?.ritualRequired ? ', ritual naming required' : ''})`,
        state.world?.notes ? `WORLD NOTES: ${truncate(state.world.notes, 800)}` : '',
        'CURRENT STATE (compact JSON):',
        JSON.stringify(stateDigest(state)),
        'RECENT TURNS:',
        transcript,
        'Record this turn. Return only the JSON object.',
    ].filter(Boolean).join('\n\n');
    return [
        { role: 'system', content: DIRECTOR_SYSTEM },
        { role: 'user', content: user },
    ];
}

export function recentTranscript(chat, endIndex, limit = 10) {
    const messages = Array.isArray(chat) ? chat : [];
    const end = Number.isFinite(Number(endIndex)) ? Math.min(Number(endIndex), messages.length - 1) : messages.length - 1;
    const start = Math.max(0, end - limit + 1);
    const lines = [];
    for (let i = start; i <= end; i++) {
        const message = messages[i];
        if (!message || message.is_system) continue;
        const speaker = message.is_user ? 'PLAYER' : (message.name || 'NARRATOR');
        const text = truncate(message.mes ?? message.content ?? '', 1200);
        if (text) lines.push(`[${i}] ${speaker}: ${text}`);
    }
    return lines.join('\n\n');
}

export function parseDirectorJson(raw) {
    let text = String(raw ?? '').trim();
    if (!text) throw new Error('Empty director response');
    const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) text = fence[1].trim();
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch {
        const start = text.indexOf('{');
        const end = text.lastIndexOf('}');
        if (start < 0 || end <= start) throw new Error('Director response contains no JSON object');
        parsed = JSON.parse(text.slice(start, end + 1));
    }
    if (Array.isArray(parsed)) return { scene: {}, ops: parsed, summary: '' };
    if (!parsed || typeof parsed !== 'object') throw new Error('Director response is not an object');
    return parsed;
}

function flattenDirectorOps(rawOps) {
    const out = [];
    for (const raw of rawOps) {
        if (!raw || typeof raw !== 'object') continue;
        if (raw.op || raw.tag || raw.type || raw.action) {
            out.push(raw);
            continue;
        }
        const keys = Object.keys(raw).filter(key => key.includes('.'));
        if (keys.length === 1 && raw[keys[0]] && typeof raw[keys[0]] === 'object') {
            out.push({ op: keys[0], ...raw[keys[0]] });
        } else {
            out.push(raw);
        }
    }
    return out;
}

function normalizeDirectorOp(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const op = safeStr(raw.op || raw.tag || raw.type || raw.action, 60);
    if (!op) return null;
    const next = { ...raw, op };
    // Small models drift on field names. Accept the obvious synonyms instead of
    // losing an otherwise well-evidenced op.
    if (op === 'thread.open' && !next.title) next.title = safeStr(next.goal || next.objective || next.quest || next.thread || next.what || next.promise || next.name || next.description || next.text, 160);
    if (op === 'thread.resolve' && !next.id) next.id = safeStr(next.what || next.thread || next.target || next.title || next.goal || next.quest, 120);
    if (op === 'cast.meet' && !next.designation) next.designation = safeStr(next.who || next.character || next.character_name || next.npc || next.person || next.name || next.entity || next.description, 120);
    if (op === 'memory.add' && !next.text) next.text = safeStr(next.what || next.fact || next.memory || next.description || next.note || next.detail, 800);
    if (op === 'map.pin' && !next.name) next.name = safeStr(next.where || next.place || next.location || next.site, 120);
    if (op === 'name.grant' && !next.entity) next.entity = safeStr(next.who || next.target || next.character, 120);
    if (!next.description && next.why) next.description = safeStr(next.why, 400);
    if (op === 'hero.resource' && !next.key) next.key = 'hp';
    if ((op === 'cast.resource' || op === 'cast.stat') && !next.id) next.id = safeStr(next.who || next.target || next.character || next.npc || next.name || next.entity, 120);
    if (op === 'hero.stat' && !next.key) next.key = safeStr(next.stat || next.name, 40);
    return next;
}

export function validateDirectorResult(parsed) {
    const scene = parsed?.scene && typeof parsed.scene === 'object' ? parsed.scene : {};
    const rawOps = Array.isArray(parsed?.ops) ? parsed.ops : [];
    const warnings = [];
    const ops = [];
    for (const raw of flattenDirectorOps(rawOps)) {
        const op = normalizeDirectorOp(raw);
        if (!op) continue;
        // Some models bundle several facts into one memory.add.
        if (op.op === 'memory.add' && Array.isArray(op.facts)) {
            for (const fact of op.facts) {
                if (!fact || typeof fact !== 'object') continue;
                ops.push({ ...op, facts: undefined, text: fact.text, witnesses: fact.witnesses || op.witnesses, kind: fact.kind || op.kind, evidence: fact.evidence || op.evidence });
            }
            continue;
        }
        ops.push(op);
    }
    if (ops.length !== rawOps.length) warnings.push(`Expanded ${rawOps.length} op(s) into ${ops.length} bookkeeping step(s).`);
    if (ops.length > OP_LIMIT) warnings.push(`Director returned ${ops.length} ops; only the first ${OP_LIMIT} were kept.`);
    const summary = safeStr(parsed?.summary, 800);
    return { scene, ops: ops.slice(0, OP_LIMIT), summary, warnings };
}

export async function runDirector({ transport, profileId, state, chat, messageIndex, strict = false, maxTokens = 2048, signal = null }) {
    if (typeof transport !== 'function') throw new Error('Director transport is not available');
    if (!profileId) throw new Error('No director profile selected');
    const messages = buildTurnMessages(state, chat, messageIndex);
    const first = await transport(profileId, messages, maxTokens, { signal });
    const firstText = extractContent(first);
    if (!firstText.trim()) {
        const finish = first?.choices?.[0]?.finish_reason || first?.finish_reason || '';
        throw new Error(`Director JSON invalid: Empty director response${finish ? ` (finish: ${finish})` : ''}`);
    }
    try {
        const parsed = parseDirectorJson(firstText);
        return { parsed: validateDirectorResult(parsed), raw: firstText, strictUsed: false };
    } catch (error) {
        if (!strict) throw new Error(`Director JSON invalid: ${error.message}`);
        const repair = [
            { role: 'system', content: 'You repair malformed JSON. Return only the corrected JSON object, no markdown.' },
            { role: 'user', content: `The previous response was invalid (${error.message}). Return the same bookkeeping result as one valid JSON object with keys scene, ops, summary.\n\nPrevious response:\n${truncate(firstText, 6000)}` },
        ];
        const second = await transport(profileId, repair, maxTokens, { signal });
        const secondText = extractContent(second);
        const parsed = parseDirectorJson(secondText);
        return { parsed: validateDirectorResult(parsed), raw: secondText, strictUsed: true };
    }
}

export function extractContent(response) {
    if (typeof response === 'string') return response;
    if (response && typeof response.content === 'string') return response.content;
    if (response && typeof response.text === 'string') return response.text;
    const choice = response?.choices?.[0];
    const message = choice?.message;
    if (message && typeof message.content === 'string') return message.content;
    if (Array.isArray(message?.content)) {
        return message.content.map(part => typeof part === 'string' ? part : (part?.text || '')).join('');
    }
    return '';
}

export function summarizeOps(chips) {
    return (chips || []).map(chip => chip.label).filter(Boolean).join(' · ');
}

export function directorLabel(state) {
    return state?.hero ? `${displayName(state.hero)} · ${state.hero.tier}` : 'Wayfarer';
}
