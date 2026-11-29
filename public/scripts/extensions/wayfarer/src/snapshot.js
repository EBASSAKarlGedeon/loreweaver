import { displayName, findEntity } from './entities.js';
import { visibleTrackers } from './trackers.js';
import { checkDirective } from './checks.js';
import { estimateTokens, safeStr, truncate } from './util.js';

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

export function buildInjection(state, { budget = 700 } = {}) {
    if (!state?.active) return { text: '', tokens: 0, omitted: 0 };

    const sections = [];
    const scene = state.scene || {};
    const sceneBits = [scene.location, scene.region, scene.time, scene.weather].filter(Boolean);
    if (sceneBits.length || scene.situation) {
        sections.push({ id: 'scene', priority: 10, lines: [
            `SCENE: ${sceneBits.join(' · ') || 'unmapped'}`,
            scene.situation ? `SITUATION: ${truncate(scene.situation, 400)}` : '',
        ].filter(Boolean) });
    }

    const hero = state.hero;
    if (hero) {
        const res = trackerLine(state, hero);
        const abilities = (hero.abilities || []).map(a => a.name).slice(0, 5).join(', ');
        const conditions = (hero.conditions || []).slice(0, 6).join(', ');
        sections.push({ id: 'hero', priority: 9, lines: [
            `HERO: ${displayName(hero)} — tier ${hero.tier}${hero.level ? `, level ${hero.level}` : ''}.${res ? ` ${res}.` : ''}`,
            conditions ? `CONDITIONS: ${conditions}` : '',
            hero.name && hero.designation && hero.name !== hero.designation ? `DESIGNATION: ${hero.designation}` : '',
            abilities ? `ABILITIES: ${abilities}` : '',
        ].filter(Boolean) });
    }

    const present = (state.present || [])
        .map(id => id === hero.id ? hero : state.cast[id])
        .filter(Boolean);
    if (present.length > 1) {
        sections.push({ id: 'present', priority: 8, lines: [
            `PRESENT: ${present.filter(e => e.id !== hero.id).map(e => {
                const trackers = trackerLine(state, e);
                return `${displayName(e)} (${e.tier})${trackers ? ` — ${trackers}` : ''}`;
            }).join(', ')}`,
        ] });
    }

    const pressure = threadPressure(state);
    const openThreads = (state.threads || []).filter(t => t.status === 'open');
    if (openThreads.length) {
        sections.push({ id: 'threads', priority: 7, lines: [
            'OPEN THREADS:',
            ...pressure.entries.slice(0, 8).map(entry => `- ${entry.thread.title}${entry.thread.kind ? ` [${entry.thread.kind}]` : ''}${entry.overdue ? ` — OVERDUE (${entry.age} turns)` : ''}`),
        ] });
    }
    if (pressure.directive) {
        sections.push({ id: 'pressure', priority: 7, lines: [`STORY PRESSURE: ${pressure.directive}`] });
    }

    const memories = (state.memory || []).filter(m => !m.archived).slice(-8);
    if (memories.length) {
        sections.push({ id: 'memory', priority: 6, lines: [
            'KNOWN (with witnesses):',
            ...memories.map(m => `- ${truncate(m.text, 220)}${memoryWitnesses(state, m) ? ` (witness: ${memoryWitnesses(state, m)})` : ''}`),
        ] });
    }

    if (state.pendingAction?.names?.length) {
        sections.push({ id: 'action', priority: 18, lines: [
            `PLAYER ACTION: ${state.pendingAction.names.join(' · ')}. This action is already part of the turn; do not explain its mechanics.`,
        ] });
    }

    if (state.pendingCheck) {
        sections.push({ id: 'referee', priority: 19, lines: [checkDirective(state.pendingCheck)] });
    }

    const lastJournal = [...(state.journal || [])].reverse().find(j => j.summary);
    if (lastJournal) {
        sections.push({ id: 'continuity', priority: 5, lines: [`CONTINUITY: ${truncate(lastJournal.summary, 300)}`] });
    }

    if (state.world?.ritualRequired) {
        sections.push({ id: 'rule', priority: 11, lines: ['RULE: Monsters are nameless until a deliberate naming ritual. Never grant a monster name without ritual evidence.'] });
    }

    // The main model writes the fiction; the director owns the ledger. Keep
    // game language out of the prose and let the interface carry the numbers.
    sections.push({ id: 'narration', priority: 20, lines: [
        'NARRATION: Write only fiction. Never name or quantify mechanics in prose — no HP/MP, stamina, levels, experience, coins, tiers, checks, rolls, trackers, or UI labels, and no parenthetical numbers. Never open or close with a status header, timestamp, location tag, weather tag, or bracketed metadata. Show cost through breath, balance, wounds, fatigue, trembling, hunger, and heat. For example, write "the blow drives the air from your lungs", never "you lose 4 HP". The interface shows every number; the prose must read as if mechanics do not exist.',
    ] });

    const header = '[WAYFARER]';
    const footer = '[/WAYFARER]';
    const budgetChars = Math.max(400, budget * 4);
    let text = header;
    let omitted = 0;
    const ordered = [...sections].sort((a, b) => b.priority - a.priority);
    for (const section of ordered) {
        const block = '\n' + section.lines.join('\n');
        if (text.length + block.length + footer.length > budgetChars) {
            omitted += section.lines.length;
            continue;
        }
        text += block;
    }
    text += '\n' + footer;
    if (omitted) text += `\n(omitted ${omitted} state lines for budget)`;
    return { text, tokens: estimateTokens(text), omitted };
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
            notes: truncate(e.notes, 400),
        })),
        threads: (state.threads || []).filter(t => t.status === 'open').map(t => ({ id: t.id, title: t.title, kind: t.kind, openedSeq: t.openedSeq })),
        memory: (state.memory || []).filter(m => !m.archived).slice(-10).map(m => ({ id: m.id, text: truncate(m.text, 300), witnesses: m.witnesses })),
        map: (state.map?.pins || []).slice(-20),
    };
}

export function findWitness(state, ref) {
    return findEntity(state, ref);
}
