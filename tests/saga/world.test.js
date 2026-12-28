import test from 'node:test';
import assert from 'node:assert/strict';
import { createAssistant } from '../../public/scripts/extensions/saga/src/assisted.js';
import { worldState, addCondition, setFacts, storyClock, invalidateWorld } from '../../public/scripts/extensions/saga/src/world.js';

const narrator = (mes = 'A quiet room.') => ({ mes });
const player = (mes = 'I wait.') => ({ mes, is_user: true });
const never = () => assert.fail('Unexpected GM request');
const reload = gm => createAssistant(worldState(JSON.parse(JSON.stringify(gm.world))));
const scene = () => [narrator(), player()];

test('exact repeat, regeneration and subject recall survive JSON round trips, then expire', async () => {
    let gm = createAssistant();
    const chat = scene();
    gm.request('How does the hearing work?');
    const response = JSON.stringify({ ruling: 'Only sworn testimony.', turns: 3, keywords: ['tribunal'] });
    await gm.resolve(chat, '', () => response, 3);
    gm = reload(gm);
    assert.equal(await gm.resolve(structuredClone(chat), '', never, 3), 'Only sworn testimony.');
    chat.push(narrator('The clerk nods.\n<gm>How does the hearing work?</gm>'), player());
    gm.queue(chat.at(-2));
    assert.equal(await gm.resolve(chat, '', never, 3), 'Only sworn testimony.');
    chat.push(narrator(), player('I enter the tribunal.'));
    assert.equal(await gm.resolve(chat, '', never, 3), 'Only sworn testimony.');
    chat.push(narrator(), player('I enter the tribunal.'));
    assert.equal(await gm.resolve(chat, '', never, 3), '');
});

test('scheduled events deliver locally once across reloads and survive regeneration', async () => {
    let gm = createAssistant();
    const chat = scene();
    addCondition(gm.world, { kind: 'after', value: '2', issue: 'Train arrives' }, 0);
    assert.equal(await gm.resolve(chat, '', never, 3), '');
    gm = reload(gm);
    chat.push(narrator(), player());
    assert.match(await gm.resolve(chat, '', never, 3), /Train arrives/);
    gm = reload(gm);
    assert.match(await gm.resolve(chat, '', never, 3), /Train arrives/);
    chat.push(narrator(), player());
    assert.equal(await gm.resolve(chat, '', never, 3), '');
});

test('clock, phrase, and fact combine into a single request, respecting persisted limit', async () => {
    let gm = createAssistant();
    const chat = scene();
    gm.request('Initial');
    await gm.resolve(chat, '', () => 'NONE', 1);
    for (const [kind, value] of [['fact','status=ready'],['clock','Day 1 09:05'],['phrase','library']]) {
        addCondition(gm.world, { kind, value, issue: kind, consult: true }, 1);
    }
    setFacts(gm.world, [{ key: 'status', value: 'ready' }]);
    chat.push(narrator('[ 🕰️ Time 9:06 AM | 🗓️ Day 1 - Monday | Royal Library ]'), player());
    gm = reload(gm);
    await gm.resolve(chat, '', never, 1);
    assert.equal(gm.status(), 'Limit reached');
    chat.push(narrator(), player());
    gm = reload(gm);
    let calls = 0;
    await gm.resolve(chat, '', messages => {
        calls++;
        assert.equal(JSON.parse(messages.at(-1).content).issue, 'fact\nclock\nphrase');
        return 'NONE';
    }, 2);
    assert.equal(calls, 1);
    assert.ok(gm.world.conditions.every(c => c.closed === 'resolved'));
});

test('clock handles different dates, noon and midnight', () => {
    assert.equal(storyClock('Time 12:01 AM | Day 2'), 'Day 00000002 00:01');
    assert.equal(storyClock('Time 12:01 PM | Day 2'), 'Day 00000002 12:01');
    assert.equal(storyClock('2026-05-07T12:20'), '2026-05-07 12:20');
});

test('model-proposed paid events require activation and edits invalidate derived records', async () => {
    const gm = createAssistant();
    const chat = scene();
    gm.request('First question');
    await gm.resolve(chat, '', () => JSON.stringify({
        ruling: 'Done', facts: [{ key: 'state', value: 'yes' }],
        conditions: [{ kind: 'after', value: 1, issue: 'Reconsider', consult: true }],
    }), 3);
    assert.equal(gm.world.conditions[0].pending, true);
    chat.push(narrator(), player());
    await gm.resolve(chat, '', never, 3);
    invalidateWorld(gm.world, 0);
    assert.equal(gm.world.rulings[0].closed, 'stale');
    assert.equal(gm.world.facts.length, 0);
    assert.equal(gm.world.history[0].stale, true);
});

test('configured action phrases ignore quoted dialogue and respect cooldown', async () => {
    const gm = createAssistant();
    const options = { triggers: 'sign the agreement', cooldown: 2 };
    const chat = [narrator(), player('“I sign the agreement.”')];
    await gm.resolve(chat, '', never, 3, options);
    chat.push(narrator(), player('I sign the agreement.'));
    await gm.resolve(chat, '', () => 'NONE', 3, options);
    assert.equal(gm.world.history[0].attempted, true);
    chat.push(narrator(), player('I sign the agreement.'));
    await gm.resolve(chat, '', never, 3, options);
    assert.equal(gm.status(), 'Cooldown');
});
