import test from 'node:test';
import assert from 'node:assert/strict';

import { createCampaign } from '../../public/scripts/extensions/wayfarer/src/schema.js';
import {
    normalizeAbility, normalizeAction, abilitySummary, findAbility,
    effectiveStat, effectiveStats, invokeAbility, preparePlayerAction,
} from '../../public/scripts/extensions/wayfarer/src/abilities.js';

function hero() {
    const state = createCampaign({ heroName: 'Ashrith', template: 'd20' });
    state.hero.stats = { might: 14, wits: 10 };
    state.hero.resources.mp = { label: 'MP', cur: 5, max: 5 };
    return state;
}

test('normalizeAbility keeps the mechanical fields and clamps bonuses', () => {
    const ability = normalizeAbility({ name: 'Ash Step', kind: 'active', stat: 'Might', bonus: 99, costKey: 'MP', costAmount: 2 });
    assert.equal(ability.kind, 'active');
    assert.equal(ability.stat, 'might');
    assert.equal(ability.bonus, 20);
    assert.equal(ability.costKey, 'mp');
    assert.equal(ability.costAmount, 2);
    assert.equal(normalizeAbility({ kind: 'bogus' }).kind, 'passive');
    assert.equal(normalizeAbility({ kind: 'bogus' }).bonus, 0);
});

test('passive abilities alter effective stats without mutating the sheet', () => {
    const state = hero();
    state.hero.abilities = [
        normalizeAbility({ name: 'Iron Read', kind: 'passive', stat: 'might', bonus: 2 }),
        normalizeAbility({ name: 'Ash Step', kind: 'active', stat: 'might', bonus: 5 }),
    ];
    assert.equal(effectiveStat(state.hero, 'might'), 16);
    assert.equal(state.hero.stats.might, 14);
    assert.deepEqual(effectiveStats(state.hero), { might: 16, wits: 10 });
});

test('findAbility matches names case-insensitively', () => {
    const state = hero();
    state.hero.abilities = [normalizeAbility({ name: 'Ash Step', kind: 'active' })];
    assert.equal(findAbility(state.hero, 'ash step').name, 'Ash Step');
    assert.equal(findAbility(state.hero, 'missing'), null);
    assert.equal(findAbility(state.hero, ''), null);
});

test('active abilities pay their cost and return a chip and bonus', () => {
    const state = hero();
    const ability = normalizeAbility({ name: 'Ash Step', kind: 'active', stat: 'might', bonus: 3, costKey: 'mp', costAmount: 2 });
    const result = invokeAbility(state.hero, ability);
    assert.equal(result.ok, true);
    assert.equal(state.hero.resources.mp.cur, 3);
    assert.equal(result.costChip.delta, -2);
    assert.equal(result.bonus.bonus, 3);
    assert.equal(result.chips.length, 2);
});

test('failed invocations leave the sheet untouched and explain why', () => {
    const state = hero();
    state.hero.resources.mp.cur = 1;
    const tooCostly = normalizeAbility({ name: 'Ash Step', kind: 'active', costKey: 'mp', costAmount: 2 });
    const result = invokeAbility(state.hero, tooCostly);
    assert.equal(result.ok, false);
    assert.match(result.error, /needs 2 MP/);
    assert.equal(state.hero.resources.mp.cur, 1);
    assert.equal(invokeAbility(state.hero, normalizeAbility({ name: 'Iron Read', kind: 'passive' })).ok, false);
});

test('player text invokes matching active abilities longest-first', () => {
    const state = hero();
    state.hero.abilities = [
        normalizeAbility({ name: 'Ash', kind: 'active', stat: 'might', bonus: 1 }),
        normalizeAbility({ name: 'Ash Step', kind: 'active', stat: 'might', bonus: 2, costKey: 'mp', costAmount: 1 }),
        normalizeAbility({ name: 'Iron Read', kind: 'passive', stat: 'might', bonus: 1 }),
    ];
    const action = preparePlayerAction(state, 'I use Ash Step to cross the gap.', 9);
    assert.deepEqual(action.names, ['Ash Step']);
    assert.equal(state.hero.resources.mp.cur, 4);
    assert.equal(state.pendingAction, action);
    assert.equal(state.pendingBoost.bonuses[0].bonus, 2);
    assert.equal(action.index, 9);
});

test('failed abilities appear as errors but are not listed as used', () => {
    const state = hero();
    state.hero.resources.mp.cur = 0;
    state.hero.abilities = [
        normalizeAbility({ name: 'Ash Step', kind: 'active', stat: 'might', bonus: 2, costKey: 'mp', costAmount: 2 }),
        normalizeAbility({ name: 'Bell Tongue', kind: 'active', stat: 'wits', bonus: 2 }),
    ];
    const action = preparePlayerAction(state, 'Ash Step and Bell Tongue.', 0);
    assert.deepEqual(action.names, ['Bell Tongue']);
    assert.equal(action.errors.length, 1);
    assert.ok(action.chips.some(chip => chip.kind === 'error'));
    assert.ok(action.bonuses.some(bonus => bonus.name === 'Bell Tongue'));
});

test('an existing pending check keeps the bonus waiting instead of applying it', () => {
    const state = hero();
    state.pendingCheck = { id: 'c1' };
    state.hero.abilities = [normalizeAbility({ name: 'Ash Step', kind: 'active', stat: 'might', bonus: 2 })];
    const action = preparePlayerAction(state, 'Ash Step.', 1);
    assert.deepEqual(action.names, ['Ash Step']);
    assert.equal(state.pendingBoost, null);
});

test('normalizeAction and abilitySummary are safe and compact', () => {
    const action = normalizeAction({ names: ['Ash Step'], chips: [{ kind: 'ability', label: 'Ash Step' }], bonuses: [{ name: 'Ash Step', stat: 'might', bonus: 2 }] });
    assert.deepEqual(action.names, ['Ash Step']);
    assert.equal(action.bonuses[0].stat, 'might');
    assert.equal(normalizeAction(null), null);
    assert.match(abilitySummary({ kind: 'active', stat: 'might', bonus: -2, costKey: 'mp', costAmount: 1 }), /Active · might −2 · costs mp 1/);
});
