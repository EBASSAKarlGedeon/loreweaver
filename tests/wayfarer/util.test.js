import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveAssistantIndex } from '../../public/scripts/extensions/wayfarer/src/util.js';

const chat = [
    { mes: 'hello', is_user: true },
    { mes: 'first reply', is_user: false },
    { mes: 'second prompt', is_user: true },
    { mes: 'latest reply', is_user: false },
];

test('resolveAssistantIndex handles SillyTavern passing chat.length', () => {
    // ST emits GENERATION_ENDED with chat.length, one past the last message.
    assert.equal(resolveAssistantIndex(chat, chat.length), 3);
});

test('resolveAssistantIndex keeps a valid assistant index and ignores user messages', () => {
    assert.equal(resolveAssistantIndex(chat, 1), 1);
    assert.equal(resolveAssistantIndex(chat, 2), 3);
    assert.equal(resolveAssistantIndex([], 0), -1);
});
