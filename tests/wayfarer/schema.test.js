import test from 'node:test';
import assert from 'node:assert/strict';

import { createCampaign, createEntity, defaultState, normalizeState } from '../../public/scripts/extensions/wayfarer/src/schema.js';

test('defaultState is dormant and complete', () => {
    const state = defaultState();
    assert.equal(state.active, false);
    assert.equal(state.schema, 1);
    assert.equal(state.seq, 0);
    assert.equal(state.world.template, 'tier');
    assert.equal(state.hero.kind, 'hero');
    assert.deepEqual(state.present, []);
    assert.deepEqual(state.cast, {});
    assert.deepEqual(state.map.pins, []);
    assert.equal(state.hero.designation, 'the protagonist');
});

test('createCampaign seeds tier resources and presence', () => {
    const state = createCampaign({ heroName: 'Ashrith', title: 'The Ashen Crown', worldName: 'ReVardanis', ritualRequired: true });
    assert.equal(state.active, true);
    assert.equal(state.title, 'The Ashen Crown');
    assert.equal(state.world.name, 'ReVardanis');
    assert.equal(state.world.ritualRequired, true);
    assert.equal(state.hero.name, 'Ashrith');
    assert.equal(state.hero.tier, 'Common');
    assert.deepEqual(state.hero.resources.hp, { label: 'HP', cur: 100, max: 100 });
    assert.deepEqual(state.hero.resources.mp, { label: 'MP', cur: 50, max: 50 });
    assert.deepEqual(state.present, [state.hero.id]);
    assert.equal(state.scene.location, 'Unmapped');
});

test('createCampaign supports d20 and freeform sheets', () => {
    const d20 = createCampaign({ heroName: 'Mara', template: 'd20' });
    assert.equal(d20.hero.level, 1);
    assert.equal(d20.hero.xpMax, 300);
    assert.equal(d20.hero.resources.hp.max, 12);
    assert.deepEqual(d20.hero.stats, { might: 10, wits: 10, heart: 10 });
    const free = createCampaign({ heroName: 'Mara', template: 'freeform' });
    assert.deepEqual(free.hero.resources, {});
    assert.deepEqual(free.hero.stats, {});
});

test('createEntity sanitises text and defaults', () => {
    const entity = createEntity({ kind: 'npc', designation: '  the warden  ', name: 'Corvin', tier: 'Common', notes: 'x'.repeat(5000) });
    assert.equal(entity.designation, 'the warden');
    assert.equal(entity.name, 'Corvin');
    assert.equal(entity.notes.length, 2000);
    assert.equal(entity.met, false);
    assert.equal(entity.status, 'unknown');
});

test('normalizeState migrates a missing template resource without losing values', () => {
    const raw = {
        active: true,
        world: { name: 'ReVardanis', template: 'tier' },
        hero: { name: 'Ashrith', resources: { hp: { label: 'HP', cur: 12, max: 30 } } },
    };
    const state = normalizeState(raw);
    assert.deepEqual(state.hero.resources.hp, { label: 'HP', cur: 12, max: 30 });
    assert.deepEqual(state.hero.resources.mp, { label: 'MP', cur: 50, max: 50 });
    assert.equal(state.present.includes(state.hero.id), true);
});

test('normalizeState clamps dirty values and drops invalid entities from presence', () => {
    const raw = {
        active: true,
        cast: {
            npc_a: { id: 'npc_a', name: 'Corvin', status: 'present', resources: { hp: { cur: 999, max: 10 } }, aliases: ['CV', 'cv', ''] },
        },
        present: ['npc_a', 'missing'],
        scene: { day: 0 },
        map: { pins: [{ name: 'Shrine', x: -5, y: 140 }] },
        seq: -4,
    };
    const state = normalizeState(raw);
    assert.equal(state.cast.npc_a.resources.hp.cur, 10);
    assert.deepEqual(state.cast.npc_a.aliases, ['CV']);
    assert.deepEqual(state.present, [state.hero.id, 'npc_a']);
    assert.equal(state.scene.day, 1);
    assert.equal(state.map.pins[0].x, 0);
    assert.equal(state.map.pins[0].y, 100);
    assert.equal(state.seq, 0);
});

test('normalizeState is idempotent', () => {
    const once = normalizeState(createCampaign({ heroName: 'Ashrith', title: 'The Ashen Crown' }));
    const twice = normalizeState(once);
    assert.deepEqual(twice, once);
});

test('normalizeState accepts an empty or hostile payload safely', () => {
    assert.equal(normalizeState(null).active, false);
    const state = normalizeState({ active: 'yes', world: { template: 'nope' } });
    assert.equal(state.active, false);
    assert.equal(state.world.template, 'tier');
    assert.equal(state.hero.kind, 'hero');
});
