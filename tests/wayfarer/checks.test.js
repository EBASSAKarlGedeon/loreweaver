import test from 'node:test';
import assert from 'node:assert/strict';

import { createCampaign } from '../../public/scripts/extensions/wayfarer/src/schema.js';
import { normalizeAbility } from '../../public/scripts/extensions/wayfarer/src/abilities.js';
import {
    dcBand, statModifier, normalizeCheck, checkOutcome, checkChip,
    applyBonusesToCheck, rollCheck, checkDirective, checkLabel,
} from '../../public/scripts/extensions/wayfarer/src/checks.js';

function state() {
    const out = createCampaign({ heroName: 'Ashrith', template: 'd20' });
    out.hero.stats = { might: 14, wits: 10 };
    out.hero.resources.mp = { label: 'MP', cur: 5, max: 5 };
    return out;
}

test('DC bands and stat modifiers are deterministic', () => {
    assert.equal(dcBand(5).id, 'trivial');
    assert.equal(dcBand(6).id, 'easy');
    assert.equal(dcBand(14).id, 'medium');
    assert.equal(dcBand(18).id, 'hard');
    assert.equal(dcBand(19).id, 'heroic');
    assert.equal(statModifier(14, 'dnd'), 2);
    assert.equal(statModifier(9, 'dnd'), -1);
    assert.equal(statModifier(14, 'raw'), 14);
});

test('a natural one fumbles and a natural max crits', () => {
    const low = rollCheck(state(), state().hero, { stat: 'might', dc: 20 }, () => 0);
    assert.equal(low.ok, true);
    assert.equal(low.check.roll, 1);
    assert.equal(low.check.fumble, true);
    assert.equal(low.check.success, false);
    const high = rollCheck(state(), state().hero, { stat: 'might', dc: 99 }, () => 0.999999);
    assert.equal(high.check.roll, 20);
    assert.equal(high.check.critical, true);
    assert.equal(high.check.success, true);
});

test('rollCheck uses effective passive stats and clears the pending boost', () => {
    const s = state();
    s.hero.abilities = [normalizeAbility({ name: 'Iron Read', kind: 'passive', stat: 'might', bonus: 2 })];
    s.pendingBoost = { bonuses: [{ name: 'Ash Step', stat: 'might', bonus: 3 }] };
    const result = rollCheck(s, s.hero, { stat: 'might', dc: 12 }, () => 0.5);
    assert.equal(result.check.roll, 11);
    assert.equal(result.check.modifier, 3);
    assert.equal(result.check.bonus, 3);
    assert.equal(s.pendingBoost, null);
});

test('spending a resource adds its value and mutates only that resource', () => {
    const s = state();
    const result = rollCheck(s, s.hero, { stat: 'might', dc: 10, spendKey: 'mp', spendAmount: 2 }, () => 0.5);
    assert.equal(result.ok, true);
    assert.equal(s.hero.resources.mp.cur, 3);
    assert.equal(result.check.spendBonus, 2);
    assert.equal(result.check.spendKey, 'mp');
    assert.equal(result.check.spendAmount, 2);
});

test('a failed roll refuses invalid stats, missing resources and the life bar', () => {
    const s = state();
    assert.equal(rollCheck(s, s.hero, {}, () => 0.5).ok, false);
    assert.equal(rollCheck(s, s.hero, { stat: 'luck' }, () => 0.5).ok, false);
    assert.equal(rollCheck(s, s.hero, { stat: 'might', spendKey: 'mp', spendAmount: 99 }, () => 0.5).ok, false);
    assert.equal(rollCheck(s, s.hero, { stat: 'might', spendKey: 'hp', spendAmount: 1 }, () => 0.5).ok, false);
    assert.equal(s.hero.resources.mp.cur, 5);
});

test('bonuses from an active ability only apply to their own stat', () => {
    const base = { stat: 'might', roll: 10, dc: 12, modifier: 0, bonus: 0, spendBonus: 0, total: 10, success: false };
    const boosted = applyBonusesToCheck(base, [{ name: 'Ash Step', stat: 'might', bonus: 3 }]);
    assert.equal(boosted.bonus, 3);
    assert.equal(boosted.total, 13);
    assert.equal(boosted.success, true);
    const untouched = applyBonusesToCheck(base, [{ name: 'Bell Tongue', stat: 'wits', bonus: 5 }]);
    assert.equal(untouched.bonus, 0);
    assert.equal(untouched.total, 10);
});

test('check labels and directives stay fiction-facing', () => {
    const check = normalizeCheck({ stat: 'might', die: 20, dc: 12, roll: 11, modifier: 2, total: 13, success: true });
    assert.equal(checkOutcome(check), 'success');
    assert.match(checkChip(check).label, /might 13 vs DC 12 · success/);
    assert.match(checkLabel(check), /MIGHT 13 vs DC 12/);
    assert.match(checkDirective(check), /Do not mention the check, the die, the DC/);
    assert.doesNotMatch(checkDirective(check), /13/);
    assert.equal(checkDirective(null), '');
    assert.equal(checkOutcome(null), '');
});
