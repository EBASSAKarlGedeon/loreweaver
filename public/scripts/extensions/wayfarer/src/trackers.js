import { TEMPLATES } from './constants.js';
import { clamp, safeInt, safeStr } from './util.js';
import { evaluateFormula } from './formula.js';

export const TRACKER_SCOPES = ['hero', 'npc', 'both'];
export const TRACKER_ROLES = ['life'];
export const TRACKER_DEFAULT_MAX = 100;
const TRACKER_FORMULA_LIMIT = 160;

// Tracker keys are stable storage keys, not display labels. Keep them ASCII so
// they remain safe in form names, message chips, and imported JSON.
export function trackerKey(value) {
    const key = safeStr(value, 40).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
    return key.slice(0, 40);
}

export function normalizeTracker(raw, index = 0) {
    const key = trackerKey(raw?.key || raw?.label || `tracker-${index + 1}`) || `tracker-${index + 1}`;
    const max = Math.max(0, safeInt(raw?.max, TRACKER_DEFAULT_MAX));
    const start = raw?.unlimited ? Math.max(0, safeInt(raw?.start, max)) : clamp(safeInt(raw?.start, max), 0, max);
    return {
        key,
        label: safeStr(raw?.label || key.toUpperCase(), 24),
        scope: TRACKER_SCOPES.includes(raw?.scope) ? raw.scope : 'hero',
        role: TRACKER_ROLES.includes(raw?.role) ? raw.role : '',
        start,
        max,
        startFormula: safeStr(raw?.startFormula, TRACKER_FORMULA_LIMIT),
        maxFormula: safeStr(raw?.maxFormula, TRACKER_FORMULA_LIMIT),
        visible: raw?.visible !== false,
        header: raw?.header !== false,
        locked: raw?.locked === true,
        unlimited: raw?.unlimited === true,
        cap: Math.max(0, safeInt(raw?.cap, 0)),
        order: clamp(safeInt(raw?.order, index), 0, 999),
    };
}

export function normalizeTrackers(values) {
    const seen = new Set();
    const out = [];
    for (const [index, raw] of (Array.isArray(values) ? values : []).entries()) {
        const tracker = normalizeTracker(raw, index);
        if (seen.has(tracker.key)) continue;
        seen.add(tracker.key);
        out.push(tracker);
    }
    return out.sort((a, b) => a.order - b.order);
}

export function defaultTrackerDefinitions(template = 'tier') {
    const tpl = TEMPLATES[template] || TEMPLATES.tier;
    return (tpl.resources || []).map((res, index) => normalizeTracker({
        key: res.key,
        label: res.label,
        // HP is the one bar every person can carry. Other template bars stay
        // hero-only until the table adds them to a cast member.
        scope: res.key === 'hp' ? 'both' : 'hero',
        start: res.cur,
        max: res.max,
        order: index,
    }, index));
}

export function trackerDefinitions(state) {
    return Array.isArray(state?.world?.trackers) ? state.world.trackers : [];
}

export function trackerDef(state, key) {
    const wanted = trackerKey(key);
    return trackerDefinitions(state).find(tracker => tracker.key === wanted) || null;
}

export function trackerAppliesTo(def, entity) {
    if (!def || !entity) return false;
    return entity.kind === 'hero' ? def.scope !== 'npc' : def.scope !== 'hero';
}

function numeric(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
}

// The formula language resolves names case-insensitively. Reserved campaign
// values win over same-named stats or trackers; every stat is also available as
// stat_<key>, and every tracker as t_<key>, so collisions stay predictable.
export function trackerFormulaContext(state, entity, def = {}, resource = null) {
    const context = {
        level: numeric(entity?.level, 1),
        xp: numeric(entity?.xp, 0),
        xpmax: Math.max(1, numeric(entity?.xpMax, 300)),
        day: Math.max(1, numeric(state?.scene?.day, 1)),
        seq: numeric(state?.seq, 0),
        max: Math.max(0, numeric(def?.max, 0)),
        start: numeric(def?.start, 0),
        cur: numeric(resource?.cur, def?.start ?? 0),
    };
    for (const [key, value] of Object.entries(entity?.stats || {})) {
        const name = trackerKey(key);
        if (!name) continue;
        context[`stat_${name}`] = numeric(value, 0);
        if (!(name in context)) context[name] = numeric(value, 0);
    }
    for (const [key, res] of Object.entries(entity?.resources || {})) {
        const name = trackerKey(key);
        if (!name) continue;
        context[`t_${name}`] = numeric(res?.cur, 0);
        context[`${name}_max`] = numeric(res?.max, 0);
        if (!(name in context)) context[name] = numeric(res?.cur, 0);
    }
    return context;
}

export function resolveTrackerMax(state, entity, def, resource = null) {
    if (!def?.maxFormula) return { value: Math.max(0, safeInt(def?.max, 0)), error: '' };
    try {
        const value = evaluateFormula(def.maxFormula, trackerFormulaContext(state, entity, def, resource));
        return { value: Math.max(0, Math.round(value)), error: '' };
    } catch (error) {
        return { value: Math.max(0, safeInt(def.max, 0)), error: String(error?.message || error) };
    }
}

export function resolveTrackerStart(state, entity, def, max = null, resource = null) {
    const ceiling = max === null ? resolveTrackerMax(state, entity, def, resource).value : Math.max(0, safeInt(max, 0));
    if (!def?.startFormula) {
        return { value: def?.unlimited ? Math.max(0, safeInt(def?.start, ceiling)) : clamp(safeInt(def?.start, ceiling), 0, ceiling), error: '' };
    }
    try {
        const value = evaluateFormula(def.startFormula, trackerFormulaContext(state, entity, { ...def, max: ceiling }, resource));
        const start = Math.max(0, Math.round(value));
        return { value: def.unlimited ? start : clamp(start, 0, ceiling), error: '' };
    } catch (error) {
        const fallback = def.unlimited ? Math.max(0, safeInt(def.start, ceiling)) : clamp(safeInt(def.start, ceiling), 0, ceiling);
        return { value: fallback, error: String(error?.message || error) };
    }
}

// Recompute every derived ceiling after a level, stat, or tracker change. A
// broken formula falls back to its literal max instead of breaking the sheet.
export function syncTrackerFormulas(state) {
    const errors = [];
    for (const entity of [state?.hero, ...Object.values(state?.cast || {})].filter(Boolean)) {
        for (const def of trackerDefinitions(state)) {
            if (!trackerAppliesTo(def, entity)) continue;
            const resource = entity.resources?.[def.key];
            if (!resource) continue;
            // A literal ceiling belongs to the definition, not to every load:
            // imported sheets may carry a table-specific max that must survive
            // until the table itself changes it. Only formulas are recomputed.
            if (!def.maxFormula) continue;
            const max = resolveTrackerMax(state, entity, def, resource);
            if (max.error) errors.push({ entity: entity.id, key: def.key, field: 'max', error: max.error });
            resource.max = max.value;
            if (!def.unlimited && resource.unlimited !== true) {
                resource.cur = clamp(numeric(resource.cur, 0), 0, resource.max);
            }
        }
    }
    return errors;
}

// The life bar is the one tracker with narrative consequences. An explicit
// role always wins; otherwise the familiar names are recognised so imported
// sheets and legacy HP keep working without a migration prompt.
export function lifeTracker(state, entity) {
    if (!entity?.resources) return null;
    const defs = trackerDefinitions(state);
    const explicit = defs.find(def => def.role === 'life' && trackerAppliesTo(def, entity) && entity.resources?.[def.key]);
    const fallback = Object.entries(entity.resources).find(([key, resource]) => {
        const worldDef = trackerDef(state, key);
        if (worldDef && !trackerAppliesTo(worldDef, entity)) return false;
        const label = safeStr(resource?.label, 24);
        return /^(hp|health|life|vitality|vigor)$/i.test(key) || /^(hp|health|life|vitality|vigor)$/i.test(label);
    });
    const key = explicit?.key || fallback?.[0];
    if (!key) return null;
    const resource = entity.resources[key];
    const def = explicit || trackerDef(state, key) || normalizeTracker({
        key,
        label: resource?.label || key.toUpperCase(),
        start: resource?.cur,
        max: resource?.max,
        scope: entity.kind === 'hero' ? 'hero' : 'npc',
    });
    const unlimited = def.unlimited === true || resource?.unlimited === true;
    return {
        key,
        label: resource?.label || def.label,
        cur: Math.max(0, numeric(resource?.cur, 0)),
        max: Math.max(0, numeric(resource?.max, 0)),
        unlimited,
        def,
        resource,
        dead: !unlimited && numeric(resource?.cur, 0) <= 0,
    };
}

// Add the template's missing definitions to an older or imported hero. This is
// deliberately separate from seeding so a hand-written tracker is never lost.
export function ensureTrackerDefinitionsForResources(state) {
    const defs = trackerDefinitions(state).slice();
    const known = new Set(defs.map(def => def.key));
    // Only hero resources become world definitions. A tracker invented for one
    // NPC stays on that NPC; promoting it would silently infect the whole cast.
    for (const entity of [state?.hero].filter(Boolean)) {
        for (const [key, res] of Object.entries(entity.resources || {})) {
            const normalizedKey = trackerKey(key);
            if (!normalizedKey || known.has(normalizedKey)) continue;
            known.add(normalizedKey);
            defs.push(normalizeTracker({
                key: normalizedKey,
                label: res.label || normalizedKey.toUpperCase(),
                // HP remains the one bar shared by everyone; any other legacy
                // hero resource keeps its original hero-only meaning.
                scope: entity.kind === 'hero' ? (normalizedKey === 'hp' ? 'both' : 'hero') : 'npc',
                start: res.cur,
                max: res.max,
                order: defs.length,
            }, defs.length));
        }
    }
    state.world.trackers = normalizeTrackers(defs);
    return state.world.trackers;
}

export function seedEntityTrackers(state, entity) {
    if (!entity) return entity;
    entity.resources = { ...(entity.resources || {}) };
    for (const def of trackerDefinitions(state)) {
        if (!trackerAppliesTo(def, entity)) continue;
        if ((entity.trackerOptOut || []).includes(def.key)) continue;
        if (entity.resources[def.key]) continue;
        const max = resolveTrackerMax(state, entity, def).value;
        const start = resolveTrackerStart(state, entity, def, max).value;
        entity.resources[def.key] = {
            label: def.label,
            cur: start,
            max,
            ...(def.unlimited ? { unlimited: true } : {}),
        };
    }
    return entity;
}

// Saving a definition updates the table and the entities that carry it. Existing
// values survive a label/max edit; only the cap is re-clamped.
export function saveTrackerDefinition(state, raw, { retroactive = true } = {}) {
    const defs = trackerDefinitions(state).slice();
    const key = trackerKey(raw?.key || raw?.label);
    const index = defs.findIndex(item => item.key === key);
    // Editing a definition keeps its place in the table; a new one lands last.
    const def = normalizeTracker({ ...raw, order: index >= 0 ? defs[index].order : defs.length }, index >= 0 ? index : defs.length);
    if (index >= 0) defs[index] = def;
    else defs.push(def);
    state.world.trackers = normalizeTrackers(defs);
    if (def.role === 'life') {
        // One life bar per sheet. A second explicit role would make death
        // resolution depend on definition order.
        for (const other of state.world.trackers) {
            if (other.key !== def.key) other.role = '';
        }
    }
    const entities = [state.hero, ...Object.values(state.cast || {})].filter(Boolean);
    for (const entity of entities) {
        if (!trackerAppliesTo(def, entity)) {
            // A scope edit is authoritative: a tracker narrowed to hero-only
            // stops appearing on cast sheets instead of lingering as a local.
            if (entity.resources?.[def.key]) delete entity.resources[def.key];
            continue;
        }
        if (!retroactive && entity.kind !== 'hero') continue;
        // An explicit world definition is authoritative: re-adding a removed
        // tracker clears the per-sheet opt-out that protected the deletion.
        entity.trackerOptOut = (entity.trackerOptOut || []).filter(key => key !== def.key);
        const existing = entity.resources?.[def.key];
        if (!existing) {
            seedEntityTrackers(state, entity);
            continue;
        }
        existing.label = def.label;
        const max = resolveTrackerMax(state, entity, def, existing).value;
        // A definition's ceiling is a cap, not a reset: an imported sheet may
        // carry a lower table-specific max. Only a formula owns the exact
        // value; otherwise editing the table must not silently fill the bar.
        existing.max = def.maxFormula ? max : Math.min(Math.max(0, safeInt(existing.max, max)), max);
        if (def.unlimited) existing.unlimited = true;
        else delete existing.unlimited;
        existing.cur = def.unlimited ? Math.max(0, safeInt(existing.cur, def.start)) : clamp(existing.cur, 0, existing.max);
    }
    syncTrackerFormulas(state);
    return def;
}

export function removeTrackerDefinition(state, key) {
    const wanted = trackerKey(key);
    state.world.trackers = trackerDefinitions(state).filter(def => def.key !== wanted);
    for (const entity of [state.hero, ...Object.values(state.cast || {})].filter(Boolean)) {
        if (entity.resources) delete entity.resources[wanted];
        entity.trackerOptOut = [...new Set([...(entity.trackerOptOut || []), wanted])];
    }
}

export function addEntityTracker(state, entity, raw) {
    if (!entity) return null;
    const key = trackerKey(raw?.key || raw?.label);
    const worldDef = trackerDef(state, key);
    if (worldDef && !trackerAppliesTo(worldDef, entity)) {
        return { error: `${worldDef.label} is ${worldDef.scope}-only; use a different key for a local tracker.` };
    }
    const def = normalizeTracker({
        ...raw,
        scope: entity.kind === 'hero' ? 'hero' : 'npc',
        order: trackerDefinitions(state).length,
    }, trackerDefinitions(state).length);
    if (entity.resources?.[def.key]) {
        return { error: `${def.label} is already on this sheet; edit it instead.` };
    }
    if (entity.kind === 'hero' && !trackerDef(state, def.key)) {
        state.world.trackers = normalizeTrackers([...trackerDefinitions(state), def]);
    }
    entity.trackerOptOut = (entity.trackerOptOut || []).filter(key => key !== def.key);
    entity.resources[def.key] = {
        label: def.label,
        cur: def.unlimited ? def.start : clamp(def.start, 0, def.max),
        max: def.max,
        ...(def.unlimited ? { unlimited: true } : {}),
    };
    return { def, resource: entity.resources[def.key] };
}

export function visibleTrackers(state, entity, { headerOnly = false, includeHidden = false } = {}) {
    const resources = entity?.resources || {};
    return Object.entries(resources)
        .map(([key, resource]) => ({
            key,
            resource,
            def: trackerDef(state, key) || normalizeTracker({ key, label: resource.label, start: resource.cur, max: resource.max, scope: entity.kind === 'hero' ? 'hero' : 'npc' }),
        }))
        .filter(item => trackerAppliesTo(item.def, entity))
        .filter(item => headerOnly || includeHidden || item.def.visible !== false)
        .filter(item => !headerOnly || item.def.header !== false)
        .sort((a, b) => (a.def.order ?? 0) - (b.def.order ?? 0));
}

export function trackerCap(state, key) {
    return trackerDef(state, key)?.cap || 0;
}

export function trackerLocked(state, key) {
    return trackerDef(state, key)?.locked === true;
}
