import test from 'node:test';
import assert from 'node:assert/strict';

import { createCampaign, normalizeState } from '../../public/scripts/extensions/wayfarer/src/schema.js';
import { deathFromState, normalizeDeath, recentLines, buildDeathMessages } from '../../public/scripts/extensions/wayfarer/src/death.js';

function state() {
    return createCampaign({ heroName: 'Ashrith', title: 'The Bell of Saint Orra', template: 'tier' });
}

test('deathFromState is silent while the life bar is alive', () => {
    const s = state();
    assert.equal(deathFromState(s), null);
    s.hero.resources.hp.cur = 0;
    const death = deathFromState(s, s.hero, { messageIndex: 4, cause: 'The bell took the last of him.' });
    assert.equal(death.key, 'hp');
    assert.equal(death.label, 'HP');
    assert.match(death.cause, /bell/);
    assert.equal(death.messageIndex, 4);
    assert.equal(death.scene, '');
});

test('normalizeDeath keeps the scene and rejects junk', () => {
    const death = normalizeDeath({ atSeq: 9, messageIndex: 2, key: 'vigor', label: 'Vigor', cause: 'Spent', scene: 'A quiet end.' });
    assert.equal(death.atSeq, 9);
    assert.equal(death.key, 'vigor');
    assert.equal(death.scene, 'A quiet end.');
    assert.equal(normalizeDeath(null), null);
    assert.equal(normalizeDeath({ key: 'hp' }).key, 'hp');
});

test('normalizeState raises a death record for an already-dead sheet', () => {
    const s = state();
    s.hero.resources.hp.cur = 0;
    const normalized = normalizeState(s);
    assert.ok(normalized.death);
    assert.equal(normalized.death.key, 'hp');
});

test('recentLines skips system notes and respects the window', () => {
    const chat = [
        { is_user: true, mes: 'one' },
        { is_system: true, mes: 'hidden' },
        { name: 'Narrator', mes: 'two' },
        { name: 'Narrator', mes: 'three' },
    ];
    const text = recentLines(chat, 3, 2);
    assert.match(text, /two/);
    assert.match(text, /three/);
    assert.doesNotMatch(text, /hidden/);
    assert.doesNotMatch(text, /one/);
});

test('buildDeathMessages carries place, cause and prose-only rules', () => {
    const s = state();
    s.hero.resources.hp.cur = 0;
    s.scene.location = 'The Bell Tower';
    s.scene.region = 'Lowmarket';
    s.threads = [{ title: 'The bell must not ring', status: 'open' }];
    s.death = deathFromState(s, s.hero, { messageIndex: 1, cause: 'The last ring.' });
    const chat = [{ name: 'Narrator', mes: 'The rope tore his hands.' }];
    const messages = buildDeathMessages(s, chat, 0);
    assert.equal(messages.length, 2);
    assert.match(messages[0].content, /Do not mention hit points/);
    assert.match(messages[1].content, /The Bell Tower/);
    assert.match(messages[1].content, /The last ring/);
    assert.match(messages[1].content, /The bell must not ring/);
    assert.match(messages[1].content, /rope tore his hands/);
});
