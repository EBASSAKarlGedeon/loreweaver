import { displayName, findEntity } from './entities.js';
import { visibleTrackers } from './trackers.js';
import { checkDirective } from './checks.js';
import { estimateTokens, safeStr, truncate } from './util.js';
import { factLines, selectFacts } from './facts.js';
import { loreLines } from './lore.js';

function trackerLine(state, entity) {
    return visibleTrackers(state, entity, { includeHidden: true })
        .slice(0, 6)
        .map(item => `${item.resource.label} ${item.resource.cur}${item.def.unlimited ? '' : `/${item.resource.max}`}`)
        .join(' · ');
}

function memoryWitnesses(state, memory) {
    return (memory.witnesses || [])
        .map(ref => {
            const entity = ref === state.hero.id ? state.hero : state.cast[ref];
            return entity ? displayName(entity) : safeStr(ref, 120);
        })
        .filter(Boolean)
        .join(', ');
}

export const SECTION_ORDER = ['scene', 'rule', 'hero', 'present', 'offscreen', 'lore', 'threads', 'pressure', 'chronicle', 'facts', 'continuity', 'memory', 'action', 'referee', 'narration'];

const SECTION_CAPS = {
    scene: 700, rule: 300, hero: 800, present: 900, offscreen: 600, lore: 1400, threads: 1000, pressure: 600,
    chronicle: 1500, facts: 1000, continuity: 500, memory: 900, action: 500, referee: 1200, narration: 1500,
};

function fitLines(section, cap) {
    const lines = [];
    let used = 0;
    let truncated = false;
    for (const line of section.lines) {
        const text = String(line ?? '');
        if (!text) continue;
        if (used + text.length + 1 <= cap) {
            lines.push(text);
            used += text.length + 1;
            continue;
        }
        if (!lines.length) lines.push(truncate(text, Math.max(20, cap - 1)));
        truncated = true;
        break;
    }
    return { lines, truncated };
}

function chronicleLines(state) {
    const chronicle = state?.chronicle || {};
    const scenes = (chronicle.scenes || []).slice(-2);
    if (!scenes.length) return [];
    const chapter = (chronicle.chapters || []).slice(-1)[0];
    const lines = ['STORY SO FAR (recap; the current scene and sheet override it):'];
    if (chapter) lines.push('CHAPTER: ' + truncate(chapter.title, 120) + ' — ' + truncate(chapter.summary, 500));
    for (const scene of scenes) {
        lines.push('- ' + truncate(scene.title, 120) + (scene.location ? ' (' + truncate(scene.location, 80) + ')' : '') + ': ' + truncate(scene.summary, 460));
    }
    return lines;
}

function sectionList(state) {
    const sections = [];
    const scene = state.scene || {};
    const sceneBits = [scene.location, scene.region, scene.time, scene.weather].filter(Boolean);
    if (sceneBits.length || scene.situation) {
        sections.push({ id: 'scene', priority: 10, cap: SECTION_CAPS.scene, lines: [
            'SCENE: ' + (sceneBits.join(' · ') || 'unmapped'),
            scene.situation ? 'SITUATION: ' + truncate(scene.situation, 400) : '',
        ].filter(Boolean) });
    }

    if (state.world?.ritualRequired) {
        sections.push({ id: 'rule', priority: 11, cap: SECTION_CAPS.rule, lines: ['RULE: Monsters are nameless until a deliberate naming ritual. Never grant a monster name without ritual evidence.'] });
    }

    const hero = state.hero;
    if (hero) {
        const res = trackerLine(state, hero);
        const abilities = (hero.abilities || []).map(a => a.name).slice(0, 5).join(', ');
        const conditions = (hero.conditions || []).slice(0, 6).join(', ');
        sections.push({ id: 'hero', priority: 9, cap: SECTION_CAPS.hero, lines: [
            'HERO: ' + displayName(hero) + ' — tier ' + hero.tier + (hero.level ? ', level ' + hero.level : '') + '.' + (res ? ' ' + res + '.' : ''),
            conditions ? 'CONDITIONS: ' + conditions : '',
            hero.name && hero.designation && hero.name !== hero.designation ? 'DESIGNATION: ' + hero.designation : '',
            abilities ? 'ABILITIES: ' + abilities : '',
        ].filter(Boolean) });
    }

    const present = (state.present || []).map(id => id === hero.id ? hero : state.cast[id]).filter(Boolean);
    if (present.length > 1) {
        sections.push({ id: 'present', priority: 8, cap: SECTION_CAPS.present, lines: [
            'PRESENT: ' + present.filter(e => e.id !== hero.id).map(e => {
                const trackers = trackerLine(state, e);
                return displayName(e) + ' (' + e.tier + ')' + (trackers ? ' — ' + trackers : '');
            }).join(', '),
        ] });
    }

    const absent = Object.values(state.cast || {}).filter(entity => entity && !(state.present || []).includes(entity.id) && entity.status !== 'dead').map(entity => {
        const beat = (entity.beats || []).slice(-1)[0];
        const bits = [displayName(entity)];
        if (entity.absentSince) bits.push('away since turn ' + entity.absentSince);
        if (entity.goal) bits.push('goal: ' + truncate(entity.goal, 160));
        if (beat?.text) bits.push('last seen: ' + truncate(beat.text, 200));
        return bits.join(' — ');
    }).filter(line => / — /.test(line)).slice(0, 6);
    if (absent.length) {
        sections.push({ id: 'offscreen', priority: 7.5, cap: SECTION_CAPS.offscreen, lines: ['ELSEWHERE (off-screen, not present; do not speak for them):', ...absent.map(line => '- ' + line)] });
    }

    const lore = loreLines(state);
    if (lore.length) sections.push({ id: 'lore', priority: 6.7, cap: SECTION_CAPS.lore, lines: lore });

    const pressure = threadPressure(state);
    const openThreads = (state.threads || []).filter(t => t.status === 'open');
    if (openThreads.length) {
        sections.push({ id: 'threads', priority: 7, cap: SECTION_CAPS.threads, lines: [
            'OPEN THREADS:',
            ...pressure.entries.slice(0, 8).map(entry => '- ' + entry.thread.title + (entry.thread.kind ? ' [' + entry.thread.kind + ']' : '') + (entry.overdue ? ' — OVERDUE (' + entry.age + ' turns)' : '')),
        ] });
    }
    if (pressure.directive) {
        sections.push({ id: 'pressure', priority: 7, cap: SECTION_CAPS.pressure, lines: ['STORY PRESSURE: ' + pressure.directive] });
    }

    const story = chronicleLines(state);
    if (story.length) sections.push({ id: 'chronicle', priority: 6.8, cap: SECTION_CAPS.chronicle, lines: story });

    const facts = factLines(state);
    if (facts.length) sections.push({ id: 'facts', priority: 6.6, cap: SECTION_CAPS.facts, lines: facts });

    const lastJournal = [...(state.journal || [])].reverse().find(j => j.summary);
    if (lastJournal) {
        sections.push({ id: 'continuity', priority: 5, cap: SECTION_CAPS.continuity, lines: ['CONTINUITY: ' + truncate(lastJournal.summary, 300)] });
    }

    const memories = (state.memory || []).filter(m => !m.archived).sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.importance || 2) - (a.importance || 2)).slice(0, 8);
    if (memories.length) {
        sections.push({ id: 'memory', priority: 6, cap: SECTION_CAPS.memory, lines: [
            'KNOWN (with witnesses):',
            ...memories.map(m => '- ' + truncate(m.text, 220) + (m.ownerId && state.cast[m.ownerId] ? ' (belongs to ' + displayName(state.cast[m.ownerId]) + ')' : '') + (memoryWitnesses(state, m) ? ' (witness: ' + memoryWitnesses(state, m) + ')' : '')),
        ] });
    }

    if (state.pendingAction?.names?.length) {
        sections.push({ id: 'action', priority: 18, cap: SECTION_CAPS.action, lines: [
            'PLAYER ACTION: ' + state.pendingAction.names.join(' · ') + '. This action is already part of the turn; do not explain its mechanics.',
        ] });
    }

    if (state.pendingCheck) {
        sections.push({ id: 'referee', priority: 19, cap: SECTION_CAPS.referee, lines: [checkDirective(state.pendingCheck)] });
    }

    // The main model writes the fiction; the director owns the ledger. Keep
    // game language out of the prose and let the interface carry the numbers.
    sections.push({ id: 'narration', priority: 20, cap: SECTION_CAPS.narration, lines: [
        'NARRATION: Write only fiction. Never name or quantify mechanics in prose — no HP/MP, stamina, levels, experience, coins, tiers, checks, rolls, trackers, or UI labels, and no parenthetical numbers. Never open or close with a status header, timestamp, location tag, weather tag, or bracketed metadata. Show cost through breath, balance, wounds, fatigue, trembling, hunger, and heat. For example, write "the blow drives the air from your lungs", never "you lose 4 HP". The interface shows every number; the prose must read as if mechanics do not exist.',
    ] });
    return sections;
}

export function buildInjection(state, { budget = 700 } = {}) {
    if (!state?.active) return { text: '', tokens: 0, omitted: 0, sections: [], dropped: [] };
    const sections = sectionList(state);
    const header = '[WAYFARER]';
    const footer = '[/WAYFARER]';
    const budgetChars = Math.max(400, budget * 4);
    const noteReserve = 48;
    const limit = Math.max(160, budgetChars - header.length - footer.length - noteReserve);
    const selected = new Map();
    const stats = new Map();
    const dropped = [];
    let used = 0;
    let omitted = 0;
    for (const section of [...sections].sort((a, b) => b.priority - a.priority)) {
        const cap = Math.min(section.cap || 1200, limit - used);
        if (cap < 20) {
            dropped.push(section.id);
            omitted += section.lines.length;
            continue;
        }
        const fitted = fitLines(section, cap);
        const block = fitted.lines.join('\n');
        if (!block || block.length > limit - used) {
            dropped.push(section.id);
            omitted += section.lines.length;
            continue;
        }
        selected.set(section.id, block);
        stats.set(section.id, { id: section.id, chars: block.length, tokens: estimateTokens(block), truncated: fitted.truncated });
        used += block.length + 1;
        if (fitted.truncated) omitted += Math.max(1, section.lines.length - fitted.lines.length);
    }
    let text = [header, ...SECTION_ORDER.map(id => selected.get(id)).filter(Boolean), footer].join('\n');
    if (omitted) text += '\n(omitted ' + omitted + ' state lines for budget)';
    return {
        text,
        tokens: estimateTokens(text),
        omitted,
        sections: SECTION_ORDER.filter(id => stats.has(id)).map(id => stats.get(id)),
        dropped: SECTION_ORDER.filter(id => dropped.includes(id)),
    };
}

export const THREAD_DUE_TURNS = 8;

// A deterministic d20 keeps the pressure reproducible: same campaign, same
// overdue threads, same nudge. The prose model receives a story directive, not
// a dice label, so no mechanic leaks into the fiction.
export function threadPressure(state) {
    const seq = Math.max(0, Number(state?.seq) || 0);
    const entries = (state?.threads || [])
        .filter(thread => thread.status === 'open')
        .map(thread => {
            const age = Math.max(0, seq - (Number(thread.openedSeq) || 0));
            return { thread, age, overdue: age >= THREAD_DUE_TURNS };
        });
    const overdue = entries.filter(entry => entry.overdue);
    let chosen = null;
    let roll = 0;
    if (overdue.length) {
        roll = (((seq + 1) * 7 + overdue.length * 13) % 20) + 1;
        chosen = overdue[(roll - 1) % overdue.length];
    }
    return {
        entries,
        overdue,
        roll,
        chosen,
        directive: chosen
            ? `A promise is overdue: "${truncate(chosen.thread.title, 120)}" has waited ${chosen.age} turns. Let it intrude on the scene now, in fiction. Do not name a mechanic, thread, tracker, or die.`
            : '',
    };
}

export function stateDigest(state) {
    const hero = state.hero;
    return {
        world: {
            name: state.world?.name,
            template: state.world?.template,
            ritualRequired: !!state.world?.ritualRequired,
            trackers: (state.world?.trackers || []).map(t => ({ key: t.key, label: t.label, scope: t.scope, role: t.role || '', max: t.max, locked: t.locked, unlimited: t.unlimited })),
        },
        scene: state.scene,
        hero: {
            id: hero.id,
            name: hero.name,
            designation: hero.designation,
            aliases: hero.aliases,
            titles: hero.titles,
            tier: hero.tier,
            level: hero.level,
            xp: hero.xp,
            xpMax: hero.xpMax,
            resources: hero.resources,
            stats: hero.stats,
            conditions: hero.conditions,
            abilities: (hero.abilities || []).map(a => ({ name: a.name, kind: a.kind, stat: a.stat, bonus: a.bonus, costKey: a.costKey, costAmount: a.costAmount })),
        },
        present: state.present,
        cast: Object.values(state.cast || {}).slice(-30).map(e => ({
            id: e.id,
            name: e.name,
            designation: e.designation,
            aliases: e.aliases,
            titles: e.titles,
            tier: e.tier,
            status: e.status,
            level: e.level,
            resources: e.resources,
            stats: e.stats,
            conditions: e.conditions,
            goal: e.goal,
            beats: (e.beats || []).slice(-2).map(beat => ({ text: truncate(beat.text, 200), day: beat.day, time: beat.time, location: beat.location })),
            notes: truncate(e.notes, 400),
        })),
        threads: (state.threads || []).filter(t => t.status === 'open').map(t => ({ id: t.id, title: t.title, kind: t.kind, openedSeq: t.openedSeq })),
        memory: (state.memory || []).filter(m => !m.archived).slice(-10).map(m => ({ id: m.id, text: truncate(m.text, 300), witnesses: m.witnesses, ownerId: m.ownerId })),
        facts: selectFacts(state, 8).map(f => ({ id: f.id, type: f.type, text: truncate(f.text, 240), importance: f.importance, durability: f.durability, subjects: f.subjects, knownBy: f.knownBy })),
        lore: (state.lore?.entries || []).map(entry => ({ title: entry.title, text: truncate(entry.text, 500), source: entry.source })),
        map: (state.map?.pins || []).slice(-20),
    };
}

export function findWitness(state, ref) {
    return findEntity(state, ref);
}
