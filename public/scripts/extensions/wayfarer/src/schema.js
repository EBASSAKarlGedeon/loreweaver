import { SCHEMA_VERSION, TEMPLATES, TIERS } from './constants.js';
import { asArray, clamp, dedupeStrings, nowIso, safeStr, uid } from './util.js';
import { defaultTrackerDefinitions, ensureTrackerDefinitionsForResources, normalizeTrackers, seedEntityTrackers, syncTrackerFormulas, trackerDef } from './trackers.js';
import { normalizeAbilities, normalizeAction, normalizeBoost } from './abilities.js';
import { normalizeCheck } from './checks.js';
import { deathFromState, normalizeDeath } from './death.js';
import { defaultChronicle, normalizeChronicle } from './chronicle.js';
import { defaultContinuity, normalizeContinuity } from './continuity.js';
import { normalizeLore } from './lore.js';
import { defaultLedger, normalizeLedger } from './facts.js';

export function createEntity({ kind = 'npc', designation = '', name = '', tier = 'Common', avatar = '', notes = '' } = {}) {
    return {
        id: uid(kind === 'hero' ? 'hero' : 'npc'),
        kind,
        designation: safeStr(designation || name || 'Unnamed', 120),
        name: safeStr(name, 120),
        aliases: [],
        titles: [],
        names: [],
        status: 'unknown',
        tier: safeStr(tier, 40),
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
        firstSeq: 0,
        lastSeq: 0,
        met: false,
    };
}

export function defaultState() {
    return {
        schema: SCHEMA_VERSION,
        active: false,
        startedAt: null,
        title: '',
        world: { name: '', template: 'tier', ritualRequired: false, notes: '', trackers: [] },
        hero: createEntity({ kind: 'hero', designation: 'the protagonist', tier: 'Common' }),
        cast: {},
        present: [],
        scene: { location: '', region: '', time: '', day: 1, weather: '', situation: '' },
        map: { pins: [], regions: [] },
        threads: [],
        memory: [],
        lore: { entries: [], seq: 0, at: '' },
        chronicle: defaultChronicle(),
        ledger: defaultLedger(),
        continuity: defaultContinuity(),
        journal: [],
        proposals: [],
        seq: 0,
        lastMessageIndex: -1,
        timelineDirty: false,
        director: { lastError: '', lastAt: null, lastSummary: '', mode: 'idle' },
        adoption: null,
        pendingCheck: null,
        lastCheck: null,
        pendingAction: null,
        pendingBoost: null,
        death: null,
    };
}

export function createCampaign({ heroName = '', characterName = '', avatar = '', title = '', template = 'tier', ritualRequired = false, worldName = '' } = {}) {
    const state = defaultState();
    const tpl = TEMPLATES[template] || TEMPLATES.tier;
    state.active = true;
    state.startedAt = nowIso();
    state.title = safeStr(title || characterName || 'New campaign', 160);
    state.world = { name: safeStr(worldName || title || '', 160), template, ritualRequired: !!ritualRequired, notes: '', trackers: defaultTrackerDefinitions(template) };
    state.hero.designation = 'the protagonist';
    state.hero.name = safeStr(heroName || characterName, 120);
    state.hero.avatar = safeStr(avatar, 500);
    state.hero.tier = tpl.heroTier;
    state.hero.status = 'present';
    state.hero.met = true;
    state.hero.firstSeq = 0;
    state.hero.lastSeq = 0;
    state.hero.resources = {};
    for (const res of tpl.resources) {
        state.hero.resources[res.key] = { label: res.label, cur: res.cur, max: res.max };
    }
    state.hero.stats = { ...(tpl.stats || {}) };
    if (tpl.level) state.hero.level = tpl.level;
    if (tpl.xp !== undefined) state.hero.xp = tpl.xp;
    if (tpl.xpMax !== undefined) state.hero.xpMax = tpl.xpMax;
    seedEntityTrackers(state, state.hero);
    state.present = [state.hero.id];
    state.scene.location = 'Unmapped';
    return state;
}

export function normalizeState(raw) {
    const base = defaultState();
    if (!raw || typeof raw !== 'object') return base;
    const state = { ...base, ...raw };
    state.schema = SCHEMA_VERSION;
    state.active = raw.active === true;
    state.world = { ...base.world, ...(raw.world || {}) };
    state.world.template = ['tier', 'd20', 'freeform'].includes(state.world.template) ? state.world.template : 'tier';
    state.world.ritualRequired = state.world.ritualRequired === true;
    const template = TEMPLATES[state.world.template] || TEMPLATES.tier;
    state.world.trackers = Array.isArray(raw.world?.trackers)
        ? normalizeTrackers(raw.world.trackers)
        : defaultTrackerDefinitions(state.world.template);
    state.hero = normalizeEntity(raw.hero, { ...base.hero, kind: 'hero' });
    state.hero.resources = { ...(state.hero.resources || {}) };
    for (const res of template.resources) {
        if (state.hero.trackerOptOut.includes(res.key)) continue;
        // A definition that was deliberately narrowed to NPCs must not be
        // reintroduced on the hero by the template migration below.
        if (trackerDef(state, res.key)?.scope === 'npc') continue;
        if (!state.hero.resources[res.key]) {
            state.hero.resources[res.key] = { label: res.label, cur: res.cur, max: res.max };
        }
    }
    ensureTrackerDefinitionsForResources(state);
    seedEntityTrackers(state, state.hero);
    state.cast = {};
    for (const [id, entity] of Object.entries(raw.cast || {})) {
        const normalized = normalizeEntity(entity, { id });
        state.cast[normalized.id] = normalized;
    }
    for (const entity of Object.values(state.cast)) seedEntityTrackers(state, entity);
    ensureTrackerDefinitionsForResources(state);
    state.present = dedupeStrings(asArray(raw.present)).filter(ref => ref === state.hero.id || state.cast[ref]);
    if (state.active && !state.present.includes(state.hero.id)) state.present.unshift(state.hero.id);
    state.scene = { ...base.scene, ...(raw.scene || {}) };
    state.scene.day = Math.max(1, Math.round(Number(state.scene.day) || 1));
    state.map = { pins: [], regions: [], ...(raw.map || {}) };
    state.map.pins = asArray(state.map.pins).map(pin => ({
        id: safeStr(pin.id || uid('pin'), 60),
        name: safeStr(pin.name || 'Pin', 120),
        x: clamp(pin.x ?? 50, 0, 100),
        y: clamp(pin.y ?? 50, 0, 100),
        region: safeStr(pin.region, 120),
        status: safeStr(pin.status || 'known', 40),
        notes: safeStr(pin.notes, 500),
    }));
    state.threads = asArray(raw.threads).map(thread => ({
        id: safeStr(thread.id || uid('thread'), 60),
        title: safeStr(thread.title || 'Unnamed thread', 160),
        kind: safeStr(thread.kind || 'thread', 40),
        status: safeStr(thread.status || 'open', 40),
        openedSeq: Math.max(0, Math.round(Number(thread.openedSeq) || 0)),
        closedSeq: thread.closedSeq ? Math.max(0, Math.round(Number(thread.closedSeq))) : null,
        evidence: safeStr(thread.evidence, 600),
        notes: safeStr(thread.notes, 1000),
    }));
    state.chronicle = normalizeChronicle(raw.chronicle);
    state.ledger = normalizeLedger(raw.ledger, state);
    state.continuity = normalizeContinuity(raw.continuity);
    state.lore = normalizeLore(raw.lore);
    state.memory = asArray(raw.memory).map(memory => ({
        id: safeStr(memory.id || uid('mem'), 60),
        text: safeStr(memory.text || '', 800),
        kind: safeStr(memory.kind || 'fact', 40),
        witnesses: dedupeStrings(asArray(memory.witnesses)),
        ownerId: safeStr(memory.ownerId, 60),
        pinned: memory.pinned === true,
        importance: clamp(Number(memory.importance) || 2, 1, 3),
        triggers: dedupeStrings(asArray(memory.triggers)).slice(0, 8),
        quote: safeStr(memory.quote || memory.evidence || '', 600),
        seq: Math.max(0, Math.round(Number(memory.seq) || 0)),
        messageIndex: Number.isFinite(Number(memory.messageIndex)) ? Math.max(0, Math.round(Number(memory.messageIndex))) : -1,
        source: safeStr(memory.source || 'director', 40),
        manual: memory.source === 'adoption' ? false : memory.manual === true,
        archived: memory.archived === true,
    })).filter(memory => memory.text);
    state.journal = asArray(raw.journal).slice(-200).map(entry => ({
        seq: Math.max(0, Math.round(Number(entry.seq) || 0)),
        at: safeStr(entry.at || nowIso(), 40),
        messageIndex: Number.isFinite(Number(entry.messageIndex)) ? Number(entry.messageIndex) : -1,
        summary: safeStr(entry.summary || '', 800),
        ops: asArray(entry.ops).map(op => ({ op: safeStr(op.op, 40), label: safeStr(op.label || op.op, 120) })),
        error: safeStr(entry.error || '', 800),
        mode: safeStr(entry.mode || 'turn', 40),
    }));
    state.proposals = asArray(raw.proposals).slice(-50);
    state.seq = Math.max(0, Math.round(Number(raw.seq) || 0));
    state.lastMessageIndex = Number.isFinite(Number(raw.lastMessageIndex)) ? Number(raw.lastMessageIndex) : -1;
    state.timelineDirty = raw.timelineDirty === true;
    state.director = { ...base.director, ...(raw.director || {}) };
    state.adoption = raw.adoption && typeof raw.adoption === 'object' ? raw.adoption : null;
    state.pendingCheck = normalizeCheck(raw.pendingCheck);
    state.lastCheck = normalizeCheck(raw.lastCheck);
    state.pendingAction = normalizeAction(raw.pendingAction);
    state.pendingBoost = normalizeBoost(raw.pendingBoost);
    state.death = normalizeDeath(raw.death);
    // Derived ceilings are recomputed after every load, level, or tracker edit.
    // A formula can never leave a stale max behind in a snapshot.
    syncTrackerFormulas(state);
    if (!state.death && state.active) state.death = deathFromState(state);
    return state;
}

function normalizeEntity(raw, fallback) {
    const base = { ...fallback };
    if (!raw || typeof raw !== 'object') {
        if (fallback.id) base.id = fallback.id;
        return base;
    }
    const entity = { ...base, ...raw };
    entity.id = safeStr(entity.id || fallback.id || uid('npc'), 60);
    entity.kind = safeStr(entity.kind || fallback.kind || 'npc', 40);
    entity.designation = safeStr(entity.designation || entity.name || 'Unnamed', 120);
    entity.name = safeStr(entity.name, 120);
    entity.aliases = dedupeStrings(entity.aliases).slice(0, 20);
    entity.titles = dedupeStrings(entity.titles).slice(0, 20);
    entity.names = asArray(entity.names).slice(-30).map(entry => ({
        name: safeStr(entry.name, 120),
        at: safeStr(entry.at, 40),
        reason: safeStr(entry.reason, 200),
        seq: Math.max(0, Math.round(Number(entry.seq) || 0)),
    })).filter(entry => entry.name);
    entity.status = safeStr(entity.status || 'unknown', 40);
    entity.tier = TIERS.includes(entity.tier) ? entity.tier : safeStr(entity.tier || 'Common', 40);
    entity.level = Math.max(1, Math.round(Number(entity.level) || 1));
    entity.xp = Math.max(0, Math.round(Number(entity.xp) || 0));
    entity.xpMax = Math.max(1, Math.round(Number(entity.xpMax) || 300));
    const rawResources = entity.resources || {};
    entity.resources = {};
    for (const [key, res] of Object.entries(rawResources)) {
        const max = Math.max(0, Number(res?.max) || 0);
        const unlimited = res?.unlimited === true;
        entity.resources[key] = {
            label: safeStr(res?.label || key.toUpperCase(), 24),
            cur: unlimited ? Math.max(0, Math.round(Number(res?.cur) || 0)) : clamp(res?.cur, 0, max || 0),
            max,
            ...(unlimited ? { unlimited: true } : {}),
        };
    }
    entity.trackerOptOut = dedupeStrings(entity.trackerOptOut).slice(0, 40);
    entity.stats = { ...(entity.stats || {}) };
    for (const key of Object.keys(entity.stats)) entity.stats[key] = Math.round(Number(entity.stats[key]) || 0);
    entity.abilities = normalizeAbilities(entity.abilities);
    entity.conditions = dedupeStrings(entity.conditions).slice(0, 30);
    entity.form = safeStr(entity.form, 120);
    entity.bio = safeStr(entity.bio, 2000);
    entity.color = /^#[0-9a-f]{3,8}$/i.test(String(entity.color || '')) ? String(entity.color) : '';
    entity.goal = safeStr(entity.goal, 300);
    entity.beats = asArray(entity.beats).slice(-20).map(beat => ({
        id: safeStr(beat.id || uid('beat'), 60),
        text: safeStr(beat.text || '', 500),
        seq: Math.max(0, Math.round(Number(beat.seq) || 0)),
        day: Math.max(0, Math.round(Number(beat.day) || 0)),
        time: safeStr(beat.time, 80),
        location: safeStr(beat.location, 120),
        at: safeStr(beat.at || nowIso(), 40),
    })).filter(beat => beat.text);
    entity.absentSince = Math.max(0, Math.round(Number(entity.absentSince) || 0));
    entity.notes = safeStr(entity.notes, 2000);
    entity.avatar = safeStr(entity.avatar, 500);
    entity.firstSeq = Math.max(0, Math.round(Number(entity.firstSeq) || 0));
    entity.lastSeq = Math.max(0, Math.round(Number(entity.lastSeq) || 0));
    entity.met = entity.met === true;
    return entity;
}
