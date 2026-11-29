import { clamp, safeInt, safeStr, uid } from './util.js';
import { trackerKey } from './trackers.js';

export const ABILITY_KINDS = ['passive', 'active'];

export function normalizeAbility(raw, index = 0) {
    const kind = ABILITY_KINDS.includes(raw?.kind) ? raw.kind : 'passive';
    const stat = trackerKey(raw?.stat || '');
    return {
        id: safeStr(raw?.id || uid('ab'), 60),
        name: safeStr(raw?.name || 'Ability', 120),
        text: safeStr(raw?.text || '', 600),
        kind,
        stat,
        bonus: clamp(safeInt(raw?.bonus, 0), -20, 20),
        costKey: trackerKey(raw?.costKey || ''),
        costAmount: Math.max(0, safeInt(raw?.costAmount, 0)),
        order: clamp(safeInt(raw?.order, index), 0, 999),
    };
}

export function normalizeAbilities(values) {
    return (Array.isArray(values) ? values : []).slice(0, 60).map(normalizeAbility);
}

// Passive abilities change the number the referee sees without changing the
// sheet's stored stat. Active abilities are one-shot invocations handled below.
export function effectiveStat(entity, key) {
    const wanted = trackerKey(key);
    if (!wanted) return 0;
    let value = safeInt(entity?.stats?.[wanted], 0);
    for (const ability of entity?.abilities || []) {
        if (ability.kind !== 'passive' || ability.stat !== wanted) continue;
        value += safeInt(ability.bonus, 0);
    }
    return value;
}

export function effectiveStats(entity) {
    const out = {};
    for (const key of Object.keys(entity?.stats || {})) out[key] = effectiveStat(entity, key);
    return out;
}

export function normalizeAction(raw) {
    if (!raw || typeof raw !== 'object') return null;
    return {
        names: (Array.isArray(raw.names) ? raw.names : []).map(name => safeStr(name, 120)).filter(Boolean).slice(0, 8),
        chips: (Array.isArray(raw.chips) ? raw.chips : []).slice(0, 8).map(chip => ({
            kind: safeStr(chip?.kind || 'ability', 40),
            label: safeStr(chip?.label || '', 160),
            detail: safeStr(chip?.detail || '', 300),
            ...(Number.isFinite(Number(chip?.delta)) ? { delta: Number(chip.delta) } : {}),
        })).filter(chip => chip.label),
        bonuses: (Array.isArray(raw.bonuses) ? raw.bonuses : []).slice(0, 8).map(bonus => ({
            name: safeStr(bonus?.name || '', 120),
            stat: trackerKey(bonus?.stat || ''),
            bonus: clamp(safeInt(bonus?.bonus, 0), -20, 20),
        })).filter(bonus => bonus.stat && bonus.bonus),
        errors: (Array.isArray(raw.errors) ? raw.errors : []).map(error => safeStr(error, 240)).filter(Boolean).slice(0, 8),
        index: Number.isFinite(Number(raw.index)) ? Number(raw.index) : -1,
        at: safeStr(raw.at || '', 40),
    };
}

export function normalizeBoost(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const bonuses = (Array.isArray(raw.bonuses) ? raw.bonuses : []).slice(0, 8).map(bonus => ({
        name: safeStr(bonus?.name || '', 120),
        stat: trackerKey(bonus?.stat || ''),
        bonus: clamp(safeInt(bonus?.bonus, 0), -20, 20),
    })).filter(bonus => bonus.stat && bonus.bonus);
    if (!bonuses.length) return null;
    return {
        bonuses,
        index: Number.isFinite(Number(raw.index)) ? Number(raw.index) : -1,
        at: safeStr(raw.at || '', 40),
    };
}

export function abilitySummary(ability) {
    if (!ability) return '';
    const bits = [ability.kind === 'active' ? 'Active' : 'Passive'];
    if (ability.stat && ability.bonus) bits.push(`${ability.stat} ${ability.bonus > 0 ? '+' : '−'}${Math.abs(ability.bonus)}`);
    if (ability.kind === 'active' && ability.costKey && ability.costAmount) bits.push(`costs ${ability.costKey} ${ability.costAmount}`);
    return bits.join(' · ');
}

export function findAbility(entity, name) {
    const wanted = safeStr(name, 120).toLowerCase();
    if (!wanted) return null;
    return (entity?.abilities || []).find(ability => ability.name.toLowerCase() === wanted) || null;
}

export function invokeAbility(entity, ability) {
    if (!ability) return { ok: false, error: 'Ability not found' };
    if (ability.kind !== 'active') return { ok: false, error: `${ability.name} is passive` };
    const cost = ability.costKey && ability.costAmount > 0 ? entity?.resources?.[ability.costKey] : null;
    if (ability.costKey && ability.costAmount > 0 && !cost) {
        return { ok: false, error: `${ability.name} needs ${ability.costKey}` };
    }
    if (cost && safeInt(cost.cur, 0) < ability.costAmount) {
        return { ok: false, error: `${ability.name} needs ${ability.costAmount} ${cost.label || ability.costKey}` };
    }
    const chips = [];
    let costChip = null;
    if (cost) {
        const before = safeInt(cost.cur, 0);
        cost.cur = before - ability.costAmount;
        costChip = { kind: 'resource', label: `${cost.label || ability.costKey} ${cost.cur}${cost.unlimited ? '' : `/${cost.max}`}`, delta: cost.cur - before };
        chips.push(costChip);
    }
    chips.push({ kind: 'ability', label: `${ability.name}${ability.stat && ability.bonus ? ` · ${ability.stat} ${ability.bonus > 0 ? '+' : '−'}${Math.abs(ability.bonus)}` : ''}` });
    return {
        ok: true,
        ability,
        costChip,
        bonus: ability.stat && ability.bonus ? { name: ability.name, stat: ability.stat, bonus: ability.bonus } : null,
        chips,
    };
}

// The player's own prose is the trigger. Only active abilities with a
// mechanical bonus are auto-invoked; passives are already part of the sheet.
export function preparePlayerAction(state, text, index = -1) {
    const body = safeStr(text, 12000).toLowerCase();
    if (!body) return null;
    const candidates = (state?.hero?.abilities || [])
        .filter(ability => ability.kind === 'active' && ability.name.length >= 3)
        .filter(ability => body.includes(ability.name.toLowerCase()))
        .sort((a, b) => b.name.length - a.name.length);
    const matches = [];
    const claimed = [];
    for (const ability of candidates) {
        if (matches.length >= 3) break;
        const needle = ability.name.toLowerCase();
        let from = 0;
        let start = -1;
        while (from <= body.length - needle.length) {
            const at = body.indexOf(needle, from);
            if (at < 0) break;
            const end = at + needle.length;
            if (!claimed.some(([low, high]) => at < high && end > low)) {
                start = at;
                claimed.push([at, end]);
                break;
            }
            from = at + 1;
        }
        if (start >= 0) matches.push(ability);
    }
    if (!matches.length) return null;
    const chips = [];
    const bonuses = [];
    const errors = [];
    const names = [];
    for (const ability of matches) {
        const result = invokeAbility(state.hero, ability);
        if (!result.ok) {
            errors.push(result.error);
            chips.push({ kind: 'error', label: result.error });
            continue;
        }
        names.push(ability.name);
        chips.push(...result.chips);
        if (result.bonus) bonuses.push(result.bonus);
    }
    if (!chips.length && !errors.length) return null;
    const action = {
        names,
        chips,
        bonuses,
        errors,
        index,
        at: new Date().toISOString(),
    };
    state.pendingAction = action;
    if (!state.pendingCheck && bonuses.length) {
        state.pendingBoost = { bonuses, index, at: action.at };
    }
    return action;
}
