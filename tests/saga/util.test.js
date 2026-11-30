import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRange, jaccard, tokenize, truncate } from '../../public/scripts/extensions/saga/src/util.js';

test('tokenize drops stopwords and keeps names', () => {
    assert.deepEqual(tokenize('The lantern is with Alice'), ['lantern', 'alice']);
});

test('tokenize splits long CJK runs', () => {
    assert.deepEqual(tokenize('龙族的秘密'), ['龙', '族', '的', '秘', '密']);
});

test('jaccard handles empty sets and overlap', () => {
    assert.equal(jaccard([], []), 1);
    assert.equal(jaccard(['a'], []), 0);
    assert.equal(jaccard(['a', 'b'], ['b', 'c']), 1 / 3);
});

test('formatRange handles manual and normal records', () => {
    assert.equal(formatRange(-1, -1), 'unscoped');
    assert.equal(formatRange(3, 3), 'message 4');
    assert.equal(formatRange(3, 5), 'messages 4–6');
});

test('truncate respects the limit', () => {
    assert.equal(truncate('abcdef', 4), 'abc…');
    assert.equal(truncate('abc', 4), 'abc');
});
