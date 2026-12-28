import test from 'node:test';
import assert from 'node:assert/strict';
import { createAssistant, DEFAULT_PROTOCOL, hideSignal, takeSignal } from '../../public/scripts/extensions/saga/src/assisted.js';
import { normalizeSettings } from '../../public/scripts/extensions/saga/src/schema.js';

const scene = () => ({ mes: 'The judge rises.\n<gm>Which testimony is admissible?</gm>', swipe_id: 1, swipes: ['Alternate.', 'raw'] });
const player = () => ({ is_user: true, mes: 'I object.' });
const unexpected = () => assert.fail('Unexpected call');

test('Assisted defaults off and keeps custom protocol and profile separate', () => {
    assert.equal(normalizeSettings({}).assisted, false);
    assert.match(DEFAULT_PROTOCOL, /<gm>/);
    const s = normalizeSettings({ assisted: true, gmProfile: 'judge', gmProtocol: 'custom', gmLimit: 99 });
    assert.equal(s.gmProfile, 'judge');
    assert.equal(s.gmProtocol, 'custom');
    assert.equal(s.gmLimit, 10);
});

test('partial and complete streaming signals stay hidden, ordinary prose is untouched', () => {
    const text = scene().mes;
    for (let i = text.indexOf('<') + 1; i <= text.length; i++) assert.equal(hideSignal(text.slice(0, i)), 'The judge rises.');
    assert.equal(hideSignal('Hello. \n'), 'Hello. \n');
    assert.equal(hideSignal('She said <gm>hello</gm>.'), 'She said <gm>hello</gm>.');
});

test('only a single short final line on a narrator reply queues a request', () => {
    const m = scene();
    assert.equal(takeSignal(m), 'Which testimony is admissible?');
    assert.deepEqual(m.swipes, ['Alternate.', 'The judge rises.']);
    assert.equal(m.mes, m.swipes[1]);
    for (const mes of ['<gm>alone</gm>', 'Test\n<gm>unfinished', 'Test\n<gm>one</gm>\n<gm>two</gm>', 'Test\n<gm>' + 'word '.repeat(21) + '</gm>', 'Test\n<gm></gm>', 'Test\n<gm>hi</gm>\nmore']) {
        assert.equal(takeSignal({ mes }), '');
    }
    assert.equal(takeSignal({ ...scene(), is_user: true }), '');
});

test('a pending issue uses current memories and only one request per player turn', async () => {
    const gm = createAssistant();
    const chat = [scene(), player()];
    gm.queue(chat[0]);
    const result = await gm.resolve(chat, 'Known facts', messages => {
        const input = JSON.parse(messages.at(-1).content);
        assert.equal(input.memory, 'Known facts');
        assert.equal(input.recent.at(-1).text, 'I object.');
        assert.doesNotMatch(messages[1].content, /<gm>/);
        return { choices: [{ message: { content: 'Objection sustained.' } }] };
    }, 3);
    assert.equal(result, 'Objection sustained.');
    assert.equal(await gm.resolve(chat, '', unexpected, 3), result);
    chat[1].mes = 'I withdraw.';
    assert.equal(await gm.resolve(chat, '', unexpected, 3), '');
});

test('edits, swipes, dismissal, and cancellation prevent execution', async () => {
    for (const change of [(gm,m) => gm.dismiss(m), (_,m) => m.swipe_id++, (_,m) => m.mes = 'edited', (_,m,p) => p.mes = 'Skip GM']) {
        const gm = createAssistant();
        const chat = [scene(), player()];
        gm.queue(chat[0]);
        change(gm, ...chat);
        assert.equal(await gm.resolve(chat, '', unexpected, 3), '');
    }
});

test('failed calls consume budget, expire after ten turns and are never automatically retried', async () => {
    const gm = createAssistant();
    const chat = [scene(), player()];
    gm.queue(chat[0]);
    await assert.rejects(gm.resolve(chat, '', () => Promise.reject(new Error('offline')), 1), /offline/);
    await gm.resolve(chat, '', unexpected, 1);
    chat.push(scene(), player());
    gm.queue(chat.at(-2));
    await assert.rejects(gm.resolve(chat, '', unexpected, 1), /limit/);
    chat.push(...Array.from({ length: 8 }, player), scene(), player());
    gm.queue(chat.at(-2));
    assert.equal(await gm.resolve(chat, '', () => 'NONE', 1), '');
});
