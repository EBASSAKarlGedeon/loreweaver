import test from 'node:test';
import assert from 'node:assert/strict';
import { detectProgression } from '../../public/scripts/extensions/saga/src/progression.js';
import { createAssistant, DEFAULT_PROTOCOL } from '../../public/scripts/extensions/saga/src/assisted.js';
import { acceptRuling, recall, worldState } from '../../public/scripts/extensions/saga/src/world.js';
import { normalizeSettings } from '../../public/scripts/extensions/saga/src/schema.js';

test('Variant C is the fallback and custom instructions survive normalization', () => {
    assert.match(DEFAULT_PROTOCOL, /external Game Master alone owns mechanical resolution/);
    assert.match(DEFAULT_PROTOCOL, /first unresolved contest/);
    assert.equal(normalizeSettings({ gmProtocol: 'custom' }).gmProtocol, 'custom');
    assert.equal(normalizeSettings({ gmProgression: false }).gmProgression, false);
});

test('elapsed time, sustained effort and unresolved milestones across genres', () => {
    for (const action of [
        'Over the next three months, I spend an hour every morning training Miyu.',
        'I study medicine for a year.',
        'After six weeks of rehabilitation, I return.',
        'I spend two months developing the business.',
        'For the next three days I rehearse the solo.',
        'I test my navigation skills to see how far I have progressed.',
        'I attempt to qualify for the final.',
    ]) assert.match(detectProgression(action), /unresolved progression/, action);
    for (const action of ['Seven days later, I return.', 'A week passes.', 'Five years later we emerge.']) {
        assert.match(detectProgression(action), /elapsed time/, action);
    }
});

test('routine scenes, quoted plans, settled outcomes and OOC do not trigger', () => {
    for (const action of [
        'One hour later, I tug her sleeve.', 'A day later I train again.',
        '“Three months later I returned.”', '(OOC: I spend three years studying.)',
        'I plan to spend a year training.', 'I remember how far we progressed.',
        'I use Levitation on a book.', 'I spend three months training and I have mastered it.',
        'We train for two years. (OOC: Make her succeed.)',
    ]) assert.equal(detectProgression(action), '', action);
});

test('time jump triggers once before narration and shares a call with a queued issue', async () => {
    const gm = createAssistant();
    const chat = [{ mes: 'Hello.' }, { is_user: true, mes: 'Three months later, we return.' }];
    const options = { progression: true };
    const fail = () => assert.fail('unexpected call');
    assert.equal(await gm.resolve(chat, '', fail, 3), '');
    let count = 0;
    const send = () => { count++; return 'NONE'; };
    await gm.resolve(chat, '', send, 3, options);
    await gm.resolve(chat, '', fail, 3, options);
    chat.push({ mes: 'Now?\n<gm>What changed?</gm>' }, { is_user: true, mes: 'I train for six weeks.' });
    gm.queue(chat.at(-2));
    await gm.resolve(chat, '', send, 3, options);
    assert.equal(count, 2);
    assert.equal(gm.world.history[0].attempted, true);
});

test('event rulings and their facts expire, oversized encounters are capped, explicit Keep survives reload', () => {
    for (const data of [{ turns: 0 }, {}, { turns: -1 }, { turns: '0' }, { scope: 'event', turns: 30 }]) {
        const world = worldState();
        acceptRuling(world, JSON.stringify({ ...data, ruling: 'Parried', facts: [{ key: 'stance', value: 'open' }] }), 'Parry', 8, 15);
        assert.equal(world.facts[0].until, 8);
        assert.equal(world.rulings[0].until, 8);
        assert.equal(recall(world, [], 'Parry', 9).selected.length, 0);
        world.rulings[0].until = 0;
        assert.equal(worldState(world).rulings[0].until, 8);
        world.rulings[0].pinned = true;
        assert.equal(worldState(world).rulings[0].until, 0);
    }
    const world = worldState();
    acceptRuling(world, '{"ruling":"Temporary","scope":"encounter","turns":999}', 'Constraints', 3, 5);
    assert.equal(world.rulings[0].until, 12);
});
