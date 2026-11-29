import { OP_LIMIT, TIERS } from './constants.js';
import { displayName, findEntity, grantName, ensureEntity } from './entities.js';
import { clamp, dedupeStrings, nowIso, proseOnly, safeInt, safeStr, uid } from './util.js';
import { resolveTrackerMax, syncTrackerFormulas, trackerAppliesTo, trackerCap, trackerDef, trackerDefinitions, trackerLocked } from './trackers.js';
import { normalizeAbility } from './abilities.js';
import { addFact, retireFact } from './facts.js';

const STRING_FIELDS = {
    'scene.set': ['location', 'region', 'time', 'weather', 'situation'],
};

function resourceChip(entity, resource, before, evidence, { owner = false } = {}) {
    const unlimited = resource.unlimited === true;
    const value = `${resource.cur}${unlimited ? '' : `/${resource.max}`}`;
    const label = `${owner ? `${displayName(entity)} · ` : ''}${resource.label} ${value}`;
    const chip = { kind: 'resource', label, detail: evidence };
    if (before !== null && resource.cur !== before) chip.delta = resource.cur - before;
    return chip;
}

function applyResource(state, entity, op, ctx, { owner = false } = {}) {
    let key = safeStr(op.key || 'hp', 40).toLowerCase();
    // A model may echo a display label instead of the stable key. Resolve it
    // against the table before treating it as a new local tracker.
    if (!trackerDef(state, key)) {
        const label = safeStr(op.key, 24).toLowerCase();
        const match = trackerDefinitions(state).find(def => def.label.toLowerCase() === label);
        if (match) key = match.key;
    }
    if (trackerLocked(state, key) && !ctx.manual) {
        return { ok: false, error: `${owner ? 'cast' : 'hero'}.resource: ${key} is locked` };
    }
    const def = trackerDef(state, key);
    if (def && !trackerAppliesTo(def, entity)) {
        return { ok: false, error: `${owner ? 'cast' : 'hero'}.resource: ${key} is ${def.scope}-only` };
    }
    const existing = entity.resources[key];
    const before = existing ? Number(existing.cur) || 0 : null;
    const resource = existing || {
        label: def?.label || key.toUpperCase(),
        cur: def?.start ?? 100,
        max: def?.max ?? 100,
        ...(def?.unlimited ? { unlimited: true } : {}),
    };
    if (def?.label) resource.label = def.label;
    if (def?.unlimited) resource.unlimited = true;
    else if (def) delete resource.unlimited;
    if (def?.maxFormula) resource.max = resolveTrackerMax(state, entity, def, resource).value;
    // A world definition owns the ceiling. Only a manual or unknown tracker
    // may be resized here; the director cannot widen its own clamp.
    if (op.max !== undefined && (ctx.manual || !def)) {
        resource.max = Math.max(0, safeInt(op.max, resource.max));
        if (!existing) resource.cur = resource.max;
    }
    if (op.set !== undefined) resource.cur = safeInt(op.set, resource.cur);
    if (op.delta !== undefined) {
        let delta = safeInt(op.delta, 0);
        const cap = trackerCap(state, key);
        if (cap > 0 && !ctx.manual) delta = clamp(delta, -cap, cap);
        resource.cur += delta;
    }
    if (resource.unlimited) resource.cur = Math.max(0, resource.cur);
    else resource.cur = clamp(resource.cur, 0, resource.max);
    entity.resources[key] = resource;
    return { ok: true, chip: resourceChip(entity, resource, before, safeStr(op.evidence, 600), { owner }) };
}

function applyStat(state, entity, op, ctx, { owner = false } = {}) {
    const key = safeStr(op.key, 40).toLowerCase();
    if (!key) return { ok: false, error: `${owner ? 'cast' : 'hero'}.stat: key required` };
    const before = safeInt(entity.stats[key], 0);
    const after = op.set !== undefined ? safeInt(op.set, before) : before + safeInt(op.delta ?? 1, 1);
    entity.stats[key] = after;
    const chip = { kind: 'stat', label: `${owner ? `${displayName(entity)} · ` : ''}${key} ${after}`, detail: safeStr(op.evidence, 600) };
    if (after !== before) chip.delta = after - before;
    return { ok: true, chip };
}

export function applyOps(state, ops, ctx = {}) {
    const results = { applied: [], chips: [], errors: [], proposals: [], warnings: [], awards: [] };
    const list = Array.isArray(ops) ? ops.slice(0, OP_LIMIT) : [];
    const seen = new Set();
    let memoryAdded = 0;
    let factsAdded = 0;

    for (const raw of list) {
        if (!raw || typeof raw !== 'object') continue;
        const op = { ...raw, op: safeStr(raw.op, 40) };
        const fingerprint = JSON.stringify(op);
        if (seen.has(fingerprint)) continue;
        seen.add(fingerprint);
        if (op.op === 'memory.add' && memoryAdded >= (ctx.maxMemory || 5)) {
            results.warnings.push('Memory cap reached; extra memory op skipped.');
            continue;
        }
        if (op.op === 'fact.add' && factsAdded >= (ctx.maxFacts || 2)) {
            results.warnings.push('Fact cap reached; extra fact op skipped.');
            continue;
        }
        try {
            const result = applyOp(state, op, { ...ctx, memoryAdded, factsAdded });
            if (result?.ok) {
                results.applied.push(result);
                if (result.chip) results.chips.push(result.chip);
                if (result.award) results.awards.push(result.award);
                if (op.op === 'memory.add') memoryAdded++;
                if (op.op === 'fact.add') factsAdded++;
            } else if (result?.proposal) {
                results.proposals.push(result.proposal);
                if (result.warning) results.warnings.push(result.warning);
            } else if (result?.error) {
                results.errors.push(result.error);
            } else if (result?.warning) {
                results.warnings.push(result.warning);
            }
        } catch (error) {
            results.errors.push(`${op.op}: ${error.message}`);
        }
    }
    syncTrackerFormulas(state);
    return results;
}

export function applyOp(state, op, ctx = {}) {
    const seq = Math.max(0, safeInt(ctx.seq ?? state.seq, 0));
    const evidence = safeStr(op.evidence, 600);
    if (!ctx.manual && !ctx.allowNoEvidence && !evidence) return { ok: false, error: `${op.op}: evidence quote required` };

    switch (op.op) {
        case 'scene.set': {
            let changed = false;
            for (const field of STRING_FIELDS['scene.set']) {
                if (op[field] === undefined) continue;
                state.scene[field] = safeStr(op[field], 240);
                changed = true;
            }
            if (op.day !== undefined) {
                state.scene.day = Math.max(1, safeInt(op.day, state.scene.day));
                changed = true;
            }
            if (op.advanceDay) {
                state.scene.day = Math.max(1, state.scene.day + 1);
                changed = true;
            }
            if (!changed) return { ok: false, error: 'scene.set: no fields' };
            return { ok: true, chip: { kind: 'scene', label: state.scene.location || 'Scene moved', detail: [state.scene.time, state.scene.weather].filter(Boolean).join(' · ') } };
        }
        case 'hero.resource':
            return applyResource(state, state.hero, op, ctx);
        case 'hero.tier': {
            const to = safeStr(op.to || op.tier, 40);
            if (!to) return { ok: false, error: 'hero.tier: target tier required' };
            if (state.world.template === 'tier' && !TIERS.includes(to)) return { ok: false, error: `hero.tier: unknown tier "${to}"` };
            const from = state.hero.tier;
            state.hero.tier = to;
            return { ok: true, chip: { kind: 'tier', label: `${from} → ${to}`, detail: evidence } };
        }
        case 'hero.level': {
            const before = state.hero.level;
            if (op.set !== undefined) state.hero.level = Math.max(1, safeInt(op.set, before));
            else state.hero.level = Math.max(1, before + safeInt(op.delta ?? 1, 1));
            if (op.xpMax !== undefined) state.hero.xpMax = Math.max(1, safeInt(op.xpMax, state.hero.xpMax));
            const chip = { kind: 'level', label: `Level ${state.hero.level}`, detail: evidence };
            if (state.hero.level !== before) chip.delta = state.hero.level - before;
            return { ok: true, chip };
        }
        case 'hero.xp': {
            const before = state.hero.xp;
            if (op.set !== undefined) state.hero.xp = Math.max(0, safeInt(op.set, before));
            else state.hero.xp = Math.max(0, before + safeInt(op.delta ?? 0, 0));
            if (op.xpMax !== undefined) state.hero.xpMax = Math.max(1, safeInt(op.xpMax, state.hero.xpMax));
            let leveled = 0;
            while (state.hero.xp >= state.hero.xpMax && leveled < 20) {
                state.hero.xp -= state.hero.xpMax;
                state.hero.level += 1;
                state.hero.xpMax = Math.max(state.hero.xpMax + 1, Math.round(state.hero.xpMax * 1.25));
                leveled++;
            }
            const chip = { kind: leveled ? 'level' : 'xp', label: leveled ? `Level ${state.hero.level}` : `XP ${state.hero.xp}/${state.hero.xpMax}`, detail: evidence };
            if (leveled) chip.delta = leveled;
            else if (state.hero.xp !== before) chip.delta = state.hero.xp - before;
            return { ok: true, chip };
        }
        case 'hero.stat':
            return applyStat(state, state.hero, op, ctx);
        case 'hero.ability': {
            const name = safeStr(op.name, 120);
            if (!name) return { ok: false, error: 'hero.ability: name required' };
            if (state.hero.abilities.some(ab => ab.name.toLowerCase() === name.toLowerCase())) {
                return { ok: false, warning: `Ability already known: ${name}` };
            }
            const ability = normalizeAbility({ ...op, id: uid('ab'), name });
            state.hero.abilities.push(ability);
            return {
                ok: true,
                award: { entityId: state.hero.id, ability },
                chip: { kind: 'ability', label: `Awarded: ${name}`, detail: ability.text || evidence },
            };
        }
        case 'cast.ability': {
            const entity = findEntity(state, op.id || op.entity || op.designation || op.who);
            if (!entity) return { ok: false, error: 'cast.ability: no entity' };
            const name = safeStr(op.ability || op.name, 120);
            if (!name) return { ok: false, error: 'cast.ability: name required' };
            if ((entity.abilities || []).some(ab => ab.name.toLowerCase() === name.toLowerCase())) {
                return { ok: false, warning: `Ability already known: ${name}` };
            }
            const ability = normalizeAbility({ ...op, name, id: uid('ab') });
            entity.abilities = entity.abilities || [];
            entity.abilities.push(ability);
            return {
                ok: true,
                award: { entityId: entity.id, ability },
                chip: { kind: 'ability', label: `${displayName(entity)} · Awarded: ${name}`, detail: ability.text || evidence },
            };
        }
        case 'hero.condition': {
            const name = safeStr(op.name, 80);
            if (!name) return { ok: false, error: 'hero.condition: name required' };
            if (op.remove) state.hero.conditions = state.hero.conditions.filter(c => c.toLowerCase() !== name.toLowerCase());
            else state.hero.conditions = dedupeStrings([...(state.hero.conditions || []), name]);
            return { ok: true, chip: { kind: 'condition', label: op.remove ? `Cleared: ${name}` : `Condition: ${name}`, detail: evidence } };
        }
        case 'name.grant':
            return grantName(state, op, { seq });
        case 'cast.meet': {
            const existing = findEntity(state, op.id || op.entity || op.name || op.designation);
            const entity = existing || ensureEntity(state, {
                kind: safeStr(op.kind || 'npc', 40),
                designation: safeStr(op.designation, 120),
                name: safeStr(op.name, 120),
                tier: safeStr(op.tier || 'Common', 40),
                notes: safeStr(op.notes, 2000),
                avatar: safeStr(op.avatar, 500),
                seq,
            });
            if (op.name && !existing) {
                const isMonster = op.kind === 'creature' || op.kind === 'monster';
                if (state.world.ritualRequired && isMonster) {
                    entity.name = '';
                    entity.designation = safeStr(op.designation || 'a nameless creature', 120);
                }
            }
            if (op.notes) entity.notes = safeStr(op.notes, 2000);
            if (op.tier && !existing) entity.tier = safeStr(op.tier, 40);
            entity.status = 'present';
            entity.met = true;
            entity.lastSeq = seq;
            if (!entity.firstSeq) entity.firstSeq = seq;
            if (!state.present.includes(entity.id)) state.present.push(entity.id);
            if (entity.id === state.hero.id) return { ok: true, entity };
            return { ok: true, entity, chip: { kind: 'cast', label: `Entered: ${displayName(entity)}`, detail: evidence } };
        }
        case 'cast.update': {
            const entity = findEntity(state, op.id || op.entity || op.name || op.designation);
            if (!entity) return { ok: false, error: 'cast.update: no entity' };
            if (op.status) entity.status = safeStr(op.status, 40);
            if (op.tier) entity.tier = safeStr(op.tier, 40);
            if (op.level !== undefined) entity.level = Math.max(1, safeInt(op.level, entity.level || 1));
            if (op.notes) entity.notes = safeStr(op.notes, 2000);
            if (op.bio) entity.bio = safeStr(op.bio, 2000);
            if (op.goal) entity.goal = safeStr(op.goal, 300);
            if (op.designation) entity.designation = safeStr(op.designation, 120);
            entity.lastSeq = seq;
            return { ok: true, entity, chip: { kind: 'cast', label: `Updated: ${displayName(entity)}`, detail: evidence } };
        }
        case 'cast.leave': {
            const entity = findEntity(state, op.id || op.entity || op.name || op.designation);
            if (!entity) return { ok: false, error: 'cast.leave: no entity' };
            state.present = state.present.filter(id => id !== entity.id);
            entity.status = safeStr(op.status || 'absent', 40);
            entity.absentSince = Math.max(1, seq);
            entity.lastSeq = seq;
            return { ok: true, entity, chip: { kind: 'cast', label: `Left: ${displayName(entity)}`, detail: evidence } };
        }
        case 'cast.enter': {
            const entity = findEntity(state, op.id || op.entity || op.name || op.designation);
            if (!entity) return { ok: false, error: 'cast.enter: no entity' };
            if (!state.present.includes(entity.id)) state.present.push(entity.id);
            entity.status = 'present';
            entity.absentSince = 0;
            entity.lastSeq = seq;
            return { ok: true, entity, chip: { kind: 'cast', label: `Entered: ${displayName(entity)}`, detail: evidence } };
        }
        case 'cast.beat': {
            const entity = findEntity(state, op.id || op.entity || op.name || op.designation);
            if (!entity) return { ok: false, error: 'cast.beat: no entity' };
            const text = safeStr(op.text, 500);
            if (!text) return { ok: false, error: 'cast.beat: text required' };
            if (!proseOnly(text)) return { ok: false, error: 'cast.beat: game mechanics are not allowed in a story beat' };
            if (op.goal) entity.goal = safeStr(op.goal, 300);
            entity.beats = Array.isArray(entity.beats) ? entity.beats : [];
            entity.beats.push({
                id: uid('beat'),
                text,
                seq: Math.max(0, seq),
                day: Math.max(0, safeInt(state.scene?.day, 1)),
                time: safeStr(state.scene?.time, 80),
                location: safeStr(state.scene?.location, 120),
                at: nowIso(),
            });
            if (entity.beats.length > 20) entity.beats.splice(0, entity.beats.length - 20);
            entity.lastSeq = seq;
            return { ok: true, entity, chip: { kind: 'cast', label: `Off-screen: ${displayName(entity)}`, detail: text.slice(0, 120) } };
        }
        case 'cast.resource': {
            const entity = findEntity(state, op.id || op.entity || op.name || op.designation);
            if (!entity) return { ok: false, error: 'cast.resource: no entity' };
            if (entity.id === state.hero.id) return applyResource(state, entity, op, ctx);
            const result = applyResource(state, entity, op, ctx, { owner: true });
            if (result.ok) entity.lastSeq = seq;
            return result;
        }
        case 'cast.stat': {
            const entity = findEntity(state, op.id || op.entity || op.name || op.designation);
            if (!entity) return { ok: false, error: 'cast.stat: no entity' };
            if (entity.id === state.hero.id) return applyStat(state, entity, op, ctx);
            const result = applyStat(state, entity, op, ctx, { owner: true });
            if (result.ok) entity.lastSeq = seq;
            return result;
        }
        case 'thread.open': {
            const title = safeStr(op.title, 160);
            if (!title) return { ok: false, error: 'thread.open: title required' };
            const existing = state.threads.find(t => t.title.toLowerCase() === title.toLowerCase() && t.status === 'open');
            if (existing) return { ok: true, thread: existing, chip: { kind: 'thread', label: `Thread: ${title}`, detail: 'already open' } };
            const thread = {
                id: uid('thread'),
                title,
                kind: safeStr(op.kind || 'thread', 40),
                status: 'open',
                openedSeq: seq,
                closedSeq: null,
                evidence,
                notes: safeStr(op.notes, 1000),
            };
            state.threads.push(thread);
            return { ok: true, thread, chip: { kind: 'thread', label: `Thread: ${title}`, detail: evidence } };
        }
        case 'thread.resolve': {
            const by = safeStr(op.id || op.title, 160).toLowerCase();
            const thread = state.threads.find(t => by && (t.id.toLowerCase() === by || t.title.toLowerCase() === by));
            if (!thread) return { ok: false, error: 'thread.resolve: no thread' };
            thread.status = 'resolved';
            thread.closedSeq = seq;
            return { ok: true, thread, chip: { kind: 'thread', label: `Resolved: ${thread.title}`, detail: evidence } };
        }
        case 'memory.add': {
            const text = safeStr(op.text, 800);
            if (!text) return { ok: false, error: 'memory.add: text required' };
            if (state.memory.some(m => m.text.toLowerCase() === text.toLowerCase() && !m.archived)) {
                return { ok: false, warning: 'Duplicate memory skipped.' };
            }
            const witnesses = dedupeStrings(op.witnesses).map(w => findEntity(state, w)?.id || safeStr(w, 120)).filter(Boolean);
            const owner = findEntity(state, op.owner);
            const memory = {
                id: uid('mem'),
                text,
                kind: safeStr(op.kind || 'fact', 40),
                witnesses: witnesses.length ? witnesses : [state.hero.id],
                ownerId: owner?.id || '',
                pinned: op.pinned === true,
                importance: clamp(Number(op.importance) || 2, 1, 3),
                triggers: dedupeStrings(op.triggers).slice(0, 8).map(trigger => safeStr(trigger, 60)),
                quote: safeStr(op.quote || evidence, 600),
                seq,
                messageIndex: Number.isFinite(Number(ctx.messageIndex)) ? Math.max(0, Math.round(Number(ctx.messageIndex))) : -1,
                source: safeStr(ctx.source || 'director', 40),
                manual: ctx.manual === true,
                archived: false,
            };
            state.memory.push(memory);
            return { ok: true, memory, chip: { kind: 'memory', label: 'Memory recorded', detail: text.slice(0, 120) } };
        }
        case 'memory.archive': {
            const memory = state.memory.find(m => m.id === op.id);
            if (!memory) return { ok: false, error: 'memory.archive: no memory' };
            memory.archived = true;
            return { ok: true, memory, chip: { kind: 'memory', label: 'Memory archived', detail: memory.text.slice(0, 120) } };
        }
        case 'fact.add': {
            const result = addFact(state, op, {
                seq,
                messageIndex: ctx.messageIndex,
                source: ctx.source || 'director',
                manual: ctx.manual === true,
            });
            if (!result.ok) return result;
            return { ok: true, fact: result.fact, superseded: result.superseded, chip: result.chip };
        }
        case 'fact.retire': {
            const result = retireFact(state, safeStr(op.id, 100), {
                seq,
                reason: safeStr(op.reason || evidence, 300),
                manual: ctx.manual === true,
            });
            if (!result.ok) return result;
            return { ok: true, fact: result.fact, chip: result.chip };
        }
        case 'map.pin': {
            const name = safeStr(op.name, 120);
            if (!name) return { ok: false, error: 'map.pin: name required' };
            const pin = {
                id: uid('pin'),
                name,
                x: clamp(op.x ?? 50, 0, 100),
                y: clamp(op.y ?? 50, 0, 100),
                region: safeStr(op.region, 120),
                status: safeStr(op.status || 'known', 40),
                notes: safeStr(op.notes, 500),
            };
            state.map.pins.push(pin);
            return { ok: true, pin, chip: { kind: 'map', label: `Map: ${name}`, detail: evidence } };
        }
        case 'map.move': {
            const pin = state.map.pins.find(p => p.id === op.id || p.name.toLowerCase() === safeStr(op.name, 120).toLowerCase());
            if (!pin) return { ok: false, error: 'map.move: no pin' };
            if (op.x !== undefined) pin.x = clamp(op.x, 0, 100);
            if (op.y !== undefined) pin.y = clamp(op.y, 0, 100);
            if (op.region) pin.region = safeStr(op.region, 120);
            return { ok: true, pin, chip: { kind: 'map', label: `Moved: ${pin.name}`, detail: evidence } };
        }
        default:
            return { ok: false, error: `Unknown op: ${op.op}` };
    }
}

export function chipLabel(chip) {
    return safeStr(chip?.label || chip?.kind || 'Changed', 160);
}
