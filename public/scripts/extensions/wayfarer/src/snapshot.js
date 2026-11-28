import { displayName, findEntity } from './entities.js';
import { estimateTokens, safeStr, truncate } from './util.js';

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
        const res = Object.values(hero.resources || {}).map(r => `${r.label} ${r.cur}/${r.max}`).join(' · ');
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
            `PRESENT: ${present.filter(e => e.id !== hero.id).map(e => `${displayName(e)} (${e.tier})`).join(', ')}`,
        ] });
    }

    const openThreads = (state.threads || []).filter(t => t.status === 'open');
    if (openThreads.length) {
        sections.push({ id: 'threads', priority: 7, lines: [
            'OPEN THREADS:',
            ...openThreads.slice(0, 8).map(t => `- ${t.title}${t.kind ? ` [${t.kind}]` : ''}`),
        ] });
    }

    const memories = (state.memory || []).filter(m => !m.archived).slice(-8);
    if (memories.length) {
        sections.push({ id: 'memory', priority: 6, lines: [
            'KNOWN (with witnesses):',
            ...memories.map(m => `- ${truncate(m.text, 220)}${memoryWitnesses(state, m) ? ` (witness: ${memoryWitnesses(state, m)})` : ''}`),
        ] });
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

export function stateDigest(state) {
    const hero = state.hero;
    return {
        world: { name: state.world?.name, template: state.world?.template, ritualRequired: !!state.world?.ritualRequired },
        scene: state.scene,
        hero: {
            id: hero.id,
            name: hero.name,
            designation: hero.designation,
            aliases: hero.aliases,
            titles: hero.titles,
            tier: hero.tier,
            level: hero.level,
            resources: hero.resources,
            conditions: hero.conditions,
            abilities: (hero.abilities || []).map(a => a.name),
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
            notes: truncate(e.notes, 400),
        })),
        threads: (state.threads || []).filter(t => t.status === 'open').map(t => ({ id: t.id, title: t.title, kind: t.kind })),
        memory: (state.memory || []).filter(m => !m.archived).slice(-10).map(m => ({ id: m.id, text: truncate(m.text, 300), witnesses: m.witnesses })),
        map: (state.map?.pins || []).slice(-20),
    };
}

export function findWitness(state, ref) {
    return findEntity(state, ref);
}
