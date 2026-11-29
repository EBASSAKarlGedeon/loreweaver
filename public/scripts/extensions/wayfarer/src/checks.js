import { clamp, safeInt, safeStr, uid } from './util.js';
import { effectiveStat } from './abilities.js';
import { lifeTracker, trackerKey } from './trackers.js';

export const CHECK_DICE = [20, 100];
export const CHECK_MODES = ['dnd', 'raw'];
export const CHECK_BANDS = [
    { id: 'trivial', label: 'trivial', max: 5 },
    { id: 'easy', label: 'easy', max: 10 },
    { id: 'medium', label: 'medium', max: 14 },
    { id: 'hard', label: 'hard', max: 18 },
    { id: 'heroic', label: 'heroic', max: Infinity },
];

export function dcBand(dc) {
    const value = Math.max(0, safeInt(dc, 12));
    return CHECK_BANDS.find(band => value <= band.max) || CHECK_BANDS[CHECK_BANDS.length - 1];
}

export function statModifier(value, mode = 'dnd') {
    const stat = safeInt(value, 0);
    return mode === 'raw' ? stat : Math.floor((stat - 10) / 2);
}

export function normalizeCheck(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const die = CHECK_DICE.includes(safeInt(raw.die, 20)) ? safeInt(raw.die, 20) : 20;
    const roll = clamp(safeInt(raw.roll, 1), 1, die);
    return {
        id: safeStr(raw.id || uid('check'), 60),
        stat: trackerKey(raw.stat || ''),
        die,
        dc: Math.max(0, safeInt(raw.dc, 12)),
        roll,
        modifier: safeInt(raw.modifier, 0),
        bonus: safeInt(raw.bonus, 0),
        spendBonus: safeInt(raw.spendBonus, 0),
        total: safeInt(raw.total, roll),
        success: raw.success === true,
        critical: raw.critical === true,
        fumble: raw.fumble === true,
        band: safeStr(raw.band || dcBand(raw.dc).id, 20),
        spendKey: trackerKey(raw.spendKey || ''),
        spendAmount: Math.max(0, safeInt(raw.spendAmount, 0)),
        at: safeStr(raw.at || '', 40),
        source: safeStr(raw.source || 'player', 20),
    };
}

export function checkOutcome(check) {
    if (!check) return '';
    if (check.critical) return 'critical success';
    if (check.fumble) return 'critical failure';
    return check.success ? 'success' : 'failure';
}

export function checkChip(check) {
    if (!check) return null;
    return {
        kind: 'check',
        label: `${check.stat || 'check'} ${check.total} vs DC ${check.dc} · ${checkOutcome(check)}`,
        detail: `${check.die}-sided die: ${check.roll}${check.bonus || check.spendBonus ? ` · bonus ${check.bonus + check.spendBonus}` : ''}`,
    };
}

export function applyBonusesToCheck(check, bonuses = []) {
    if (!check) return null;
    const matching = bonuses.filter(bonus => !bonus.stat || bonus.stat === check.stat);
    if (!matching.length) return check;
    const bonus = matching.reduce((sum, item) => sum + safeInt(item.bonus, 0), 0);
    const next = { ...check, bonus: safeInt(check.bonus, 0) + bonus, at: new Date().toISOString() };
    next.total = next.roll + next.modifier + next.bonus + next.spendBonus;
    next.success = next.critical ? true : next.fumble ? false : next.total >= next.dc;
    return next;
}

// Deterministic local referee. The model never chooses the die, the DC, or the
// outcome; it only receives the fiction-facing direction below.
export function rollCheck(state, entity, options = {}, rng = Math.random) {
    const stat = trackerKey(options.stat || '');
    if (!stat) return { ok: false, error: 'Choose a stat to check.' };
    if (!Object.prototype.hasOwnProperty.call(entity?.stats || {}, stat)) {
        return { ok: false, error: `This sheet has no ${stat} stat.` };
    }
    const die = CHECK_DICE.includes(safeInt(options.die, 20)) ? safeInt(options.die, 20) : 20;
    const dc = Math.max(0, safeInt(options.dc, 12));
    const mode = CHECK_MODES.includes(options.mode) ? options.mode : 'dnd';
    const base = effectiveStat(entity, stat);
    const modifier = statModifier(base, mode);
    let spendBonus = 0;
    let spendKey = '';
    let spendAmount = 0;
    if (options.spendKey) {
        spendKey = trackerKey(options.spendKey);
        spendAmount = Math.max(0, safeInt(options.spendAmount, 0));
        if (lifeTracker(state, entity)?.key === spendKey) {
            return { ok: false, error: 'Effort cannot be paid from the life bar.' };
        }
        const resource = entity?.resources?.[spendKey];
        if (!resource) return { ok: false, error: `No ${spendKey} tracker to spend.` };
        if (spendAmount > 0 && safeInt(resource.cur, 0) < spendAmount) {
            return { ok: false, error: `Not enough ${resource.label || spendKey} for that effort.` };
        }
        if (spendAmount > 0) {
            resource.cur -= spendAmount;
            spendBonus = spendAmount;
        }
    }
    let pendingBonus = 0;
    const boosts = Array.isArray(state?.pendingBoost?.bonuses) ? state.pendingBoost.bonuses : [];
    for (const boost of boosts) {
        if (!boost?.stat || boost.stat === stat) pendingBonus += safeInt(boost.bonus, 0);
    }
    if (state) state.pendingBoost = null;
    const raw = Number(rng());
    const roll = Math.floor(clamp(Number.isFinite(raw) ? raw : 0, 0, 0.999999) * die) + 1;
    const critical = roll === die;
    const fumble = roll === 1;
    const total = roll + modifier + pendingBonus + spendBonus;
    const success = critical ? true : fumble ? false : total >= dc;
    return {
        ok: true,
        check: {
            id: uid('check'),
            stat,
            die,
            dc,
            roll,
            modifier,
            bonus: pendingBonus,
            spendBonus,
            total,
            success,
            critical,
            fumble,
            band: dcBand(dc).id,
            spendKey,
            spendAmount,
            at: new Date().toISOString(),
            source: 'player',
        },
    };
}

export function checkDirective(check) {
    if (!check) return '';
    const outcome = checkOutcome(check);
    const guidance = check.critical
        ? 'The attempt succeeds beyond the player’s expectation, with an extra advantage or discovery.'
        : check.fumble
            ? 'The attempt fails badly; introduce a concrete complication that follows from the action.'
            : check.success
                ? 'The attempt succeeds, but let the natural cost, noise, or consequence of the action remain.'
                : 'The attempt fails; the situation changes in a way the player must now answer.';
    return [
        'REFEREE RESULT — authoritative, already resolved before this reply:',
        `${outcome}. ${guidance}`,
        'Write the outcome as fiction. Do not mention the check, the die, the DC, the stat, the total, or any game term. Never narrate a number.',
    ].join(' ');
}

export function checkLabel(check) {
    if (!check) return '';
    return `${(check.stat || 'check').toUpperCase()} ${check.total} vs DC ${check.dc}`;
}
