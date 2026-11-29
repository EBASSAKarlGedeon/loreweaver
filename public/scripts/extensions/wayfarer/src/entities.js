import { dedupeStrings, nowIso, safeStr, uid } from './util.js';
import { seedEntityTrackers } from './trackers.js';

export function displayName(entity) {
    if (!entity) return 'Unnamed';
    return safeStr(entity.name || entity.designation || 'Unnamed', 120);
}

export function refKey(value) {
    return safeStr(value, 200).toLowerCase();
}

export function allEntities(state) {
    return [state.hero, ...Object.values(state.cast || {})].filter(Boolean);
}

export function findEntity(state, ref) {
    const key = refKey(ref);
    if (!key) return null;
    const hero = state.hero;
    const heroKeys = [hero.id, hero.name, hero.designation, ...(hero.aliases || [])].map(refKey);
    if (key === 'hero' || key === 'protagonist' || heroKeys.includes(key)) return hero;
    for (const entity of Object.values(state.cast || {})) {
        const keys = [entity.id, entity.name, entity.designation, ...(entity.aliases || [])].map(refKey);
        if (keys.includes(key)) return entity;
    }
    return null;
}

export function ensureEntity(state, { kind = 'npc', designation = '', name = '', tier = 'Common', notes = '', avatar = '', seq = 0 } = {}) {
    const existing = findEntity(state, name || designation);
    if (existing) return existing;
    const entity = {
        id: uid('npc'),
        kind,
        designation: safeStr(designation || name || 'Unnamed', 120),
        name: safeStr(name, 120),
        aliases: [],
        titles: [],
        names: [],
        status: 'present',
        tier: safeStr(tier || 'Common', 40),
        level: 1,
        xp: 0,
        xpMax: 300,
        resources: {},
        trackerOptOut: [],
        stats: {},
        abilities: [],
        conditions: [],
        form: '',
        bio: '',
        color: '',
        goal: '',
        beats: [],
        absentSince: 0,
        notes: safeStr(notes, 2000),
        avatar: safeStr(avatar, 500),
        firstSeq: seq,
        lastSeq: seq,
        met: true,
    };
    seedEntityTrackers(state, entity);
    state.cast[entity.id] = entity;
    return entity;
}

export function addProposal(state, proposal) {
    const item = {
        id: uid('prop'),
        at: nowIso(),
        status: 'pending',
        ...proposal,
    };
    const duplicate = (state.proposals || []).some(p =>
        p.status === 'pending' &&
        p.type === item.type &&
        refKey(p.entityId) === refKey(item.entityId) &&
        refKey(p.name || '') === refKey(item.name || '') &&
        refKey(p.targetId || '') === refKey(item.targetId || ''),
    );
    if (!duplicate) state.proposals.push(item);
    return item;
}

export function grantName(state, op, ctx = {}) {
    const ref = op.entity || op.id || op.designation || op.name;
    let entity = findEntity(state, ref);
    if (!entity) {
        // A director may learn a character's name in the same turn the character
        // appears. Create the shell first, then run the normal naming gate.
        const name = safeStr(op.name, 120);
        if (!name) return { ok: false, error: `name.grant: no entity "${ref}"` };
        const seq = ctx.seq || state.seq || 0;
        entity = ensureEntity(state, {
            kind: op.being === 'monster' ? 'creature' : 'npc',
            designation: safeStr(ref, 120),
            name: '',
            seq,
        });
        entity.status = 'present';
        entity.met = true;
        entity.firstSeq = entity.firstSeq || seq;
        entity.lastSeq = seq;
        if (!state.present.includes(entity.id)) state.present.push(entity.id);
    }
    const name = safeStr(op.name, 120);
    if (!name) return { ok: false, error: 'name.grant: empty name' };
    if (!safeStr(op.evidence, 420)) return { ok: false, error: 'name.grant: evidence required' };

    const isMonster = op.being === 'monster' || entity.kind === 'creature' || entity.kind === 'monster';
    if (state.world.ritualRequired && isMonster && op.ritual !== true) {
        const proposal = addProposal(state, {
            type: 'name',
            entityId: entity.id,
            name,
            aliases: dedupeStrings(op.aliases),
            titles: dedupeStrings(op.titles),
            evidence: safeStr(op.evidence, 420),
            reason: 'ritual required by this world',
            seq: ctx.seq || state.seq,
        });
        return { ok: false, proposal, warning: 'Ritual world: the name is proposed, not granted.' };
    }

    const collision = allEntities(state).find(other => other.id !== entity.id && refKey(other.name) === refKey(name));
    if (collision) {
        const proposal = addProposal(state, {
            type: 'merge',
            entityId: entity.id,
            targetId: collision.id,
            name,
            evidence: safeStr(op.evidence, 420),
            reason: `the name "${name}" already belongs to ${displayName(collision)}`,
            seq: ctx.seq || state.seq,
        });
        return { ok: false, proposal, warning: 'Name collision: merge confirmation required.' };
    }

    const oldName = entity.name;
    if (oldName && refKey(oldName) !== refKey(name)) {
        entity.aliases = dedupeStrings([...(entity.aliases || []), oldName]);
        entity.names = [...(entity.names || []), { name: oldName, at: nowIso(), reason: 'replaced', seq: ctx.seq || state.seq }].slice(-30);
    }
    entity.name = name;
    entity.aliases = dedupeStrings([...(entity.aliases || []), ...(op.aliases || [])]).slice(0, 20);
    entity.titles = dedupeStrings([...(entity.titles || []), ...(op.titles || [])]).slice(0, 20);
    entity.names = [...(entity.names || []), { name, at: nowIso(), reason: safeStr(op.reason || 'named', 200), seq: ctx.seq || state.seq }].slice(-30);
    entity.lastSeq = ctx.seq || state.seq;
    return {
        ok: true,
        entity,
        chip: { kind: 'name', label: oldName ? `${oldName} → ${name}` : `Named: ${name}`, detail: safeStr(op.evidence, 240) },
    };
}

export function mergeEntities(state, fromRef, intoRef) {
    const from = findEntity(state, fromRef);
    const into = findEntity(state, intoRef);
    if (!from || !into) return { ok: false, error: 'merge: both entities must exist' };
    if (from.id === into.id) return { ok: false, error: 'merge: same entity' };
    if (from.id === state.hero.id) return { ok: false, error: 'merge: cannot merge the hero away' };

    into.aliases = dedupeStrings([...(into.aliases || []), from.name, from.designation, ...(from.aliases || [])]);
    into.titles = dedupeStrings([...(into.titles || []), ...(from.titles || [])]);
    into.names = [...(into.names || []), ...(from.names || [])].slice(-30);
    into.abilities = [...(into.abilities || []), ...(from.abilities || [])].slice(0, 60);
    into.conditions = dedupeStrings([...(into.conditions || []), ...(from.conditions || [])]);
    into.resources = { ...(from.resources || {}), ...(into.resources || {}) };
    into.stats = { ...(from.stats || {}), ...(into.stats || {}) };
    into.notes = [into.notes, from.notes].filter(Boolean).join('\n\n').slice(0, 2000);
    into.lastSeq = Math.max(into.lastSeq || 0, from.lastSeq || 0);
    into.firstSeq = Math.min(into.firstSeq || 0, from.firstSeq || 0);
    delete state.cast[from.id];
    state.present = (state.present || []).filter(id => id !== from.id);
    if (!state.present.includes(into.id)) state.present.push(into.id);
    return { ok: true, entity: into };
}

export function presentEntities(state) {
    return (state.present || [])
        .map(id => id === state.hero.id ? state.hero : state.cast[id])
        .filter(Boolean);
}

export function entityAvatar(entity, fallback = '') {
    return safeStr(entity?.avatar || fallback, 500);
}
