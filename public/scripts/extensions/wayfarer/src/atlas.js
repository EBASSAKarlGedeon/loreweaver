// The Memory Atlas is a reading surface over state that already exists. It
// never invents a second ledger: scenes, facts, memories, threads and cast
// are projected into one timeline with a source turn when one is known.

import { displayName } from './entities.js';
import { activeFacts, ledgerFacts } from './facts.js';

export const ATLAS_FILTERS = [
    ['all', 'All'],
    ['scene', 'Scenes'],
    ['fact', 'Facts'],
    ['memory', 'Witnessed'],
    ['thread', 'Threads'],
    ['world', 'World'],
];

function finiteIndex(value) {
    const index = Number(value);
    return Number.isFinite(index) && index >= 0 ? Math.round(index) : -1;
}

function indexForSeq(snapshots, seq) {
    const wanted = Number(seq);
    if (!Number.isFinite(wanted)) return -1;
    const hit = (snapshots || []).find(entry => Number(entry.seq) === wanted);
    return hit ? finiteIndex(hit.index) : -1;
}

function secretVisible(fact, reveal) {
    return reveal || fact.type !== 'secret';
}

export function atlasEntries(state, { filter = 'all', reveal = false, snapshots = [], limit = 32 } = {}) {
    const out = [];
    const scenes = (state.chronicle?.scenes || []);
    for (const scene of scenes) {
        out.push({
            id: 'scene_' + scene.id,
            kind: 'scene',
            seq: Math.max(0, Number(scene.closedSeq) || 0),
            title: scene.title || 'Scene',
            summary: scene.summary || '',
            meta: [scene.location, (scene.participants || []).map(person => person.name).filter(Boolean).join(', ')].filter(Boolean).join(' · '),
            index: finiteIndex(scene.sourceTo) >= 0 ? finiteIndex(scene.sourceTo) : indexForSeq(snapshots, scene.closedSeq),
        });
    }
    for (const fact of ledgerFacts(state)) {
        if (!secretVisible(fact, reveal)) continue;
        out.push({
            id: 'fact_' + fact.id,
            kind: 'fact',
            factId: fact.id,
            seq: Math.max(0, Number(fact.validFrom) || 0),
            title: fact.type || 'fact',
            summary: fact.text,
            meta: [fact.status === 'retired' ? 'retired' : 'durable', fact.pinned ? 'pinned' : '', (fact.subjects || []).map(subject => subject.name).filter(Boolean).join(', ')].filter(Boolean).join(' · '),
            retired: fact.status === 'retired',
            secret: fact.type === 'secret',
            index: finiteIndex(fact.source?.messageIndex) >= 0 ? finiteIndex(fact.source.messageIndex) : indexForSeq(snapshots, fact.validFrom),
        });
    }
    for (const memory of (state.memory || [])) {
        if (memory.archived) continue;
        out.push({
            id: 'memory_' + memory.id,
            kind: 'memory',
            seq: Math.max(0, Number(memory.seq) || 0),
            title: memory.manual ? 'Note' : (memory.kind || 'Memory'),
            summary: memory.text,
            meta: memory.manual ? 'manual' : (memory.source === 'adoption' ? 'adoption' : 'witnessed'),
            index: finiteIndex(memory.messageIndex) >= 0 ? finiteIndex(memory.messageIndex) : indexForSeq(snapshots, memory.seq),
        });
    }
    for (const thread of (state.threads || [])) {
        out.push({
            id: 'thread_' + thread.id,
            kind: 'thread',
            seq: Math.max(0, Number(thread.openedSeq) || 0),
            title: thread.title || 'Thread',
            summary: thread.kind || '',
            meta: thread.status || 'open',
            index: indexForSeq(snapshots, thread.openedSeq),
        });
    }
    const entities = [state.hero, ...Object.values(state.cast || {})].filter(Boolean);
    for (const entity of entities) {
        out.push({
            id: 'entity_' + entity.id,
            kind: 'world',
            entityId: entity.id,
            seq: Math.max(0, Number(entity.lastSeq) || 0),
            title: displayName(entity),
            summary: [entity.tier, entity.status].filter(Boolean).join(' · '),
            meta: (entity.conditions || []).slice(0, 3).join(', '),
            index: indexForSeq(snapshots, entity.lastSeq),
        });
    }
    const filtered = filter === 'all' ? out : out.filter(entry => entry.kind === filter);
    return filtered
        .sort((a, b) => (b.seq - a.seq) || a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title))
        .slice(0, Math.max(1, limit));
}

export function worldIndex(state, { reveal = false } = {}) {
    const allFacts = ledgerFacts(state);
    const facts = allFacts.filter(fact => secretVisible(fact, reveal));
    const secrets = allFacts.filter(fact => fact.type === 'secret' && fact.status === 'active');
    const entities = [state.hero, ...Object.values(state.cast || {})].filter(Boolean).map(entity => {
        const related = facts.filter(fact => (fact.subjects || []).some(subject => subject.id === entity.id));
        const knownSecrets = secrets.filter(fact => (fact.knownBy || []).some(subject => subject.id === entity.id));
        return {
            id: entity.id,
            name: displayName(entity),
            tier: entity.tier || '',
            status: entity.status || 'unknown',
            present: (state.present || []).includes(entity.id),
            facts: related.slice(-4).reverse(),
            count: related.length,
            secretsKnown: knownSecrets.length,
            secretsUnknown: Math.max(0, secrets.length - knownSecrets.length),
        };
    }).sort((a, b) => (Number(b.present) - Number(a.present)) || a.name.localeCompare(b.name));
    const places = new Map();
    for (const fact of facts) {
        for (const subject of (fact.subjects || [])) {
            if (!subject.name || subject.id) continue;
            const current = places.get(subject.name) || { name: subject.name, facts: [], count: 0 };
            current.facts.push(fact);
            current.count++;
            places.set(subject.name, current);
        }
    }
    return { entities, places: [...places.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)) };
}

export function atlasCounts(state) {
    return {
        scenes: (state.chronicle?.scenes || []).length,
        facts: activeFacts(state).length,
        memories: (state.memory || []).filter(memory => !memory.archived).length,
        threads: (state.threads || []).filter(thread => thread.status === 'open').length,
        cast: Object.keys(state.cast || {}).length,
    };
}
