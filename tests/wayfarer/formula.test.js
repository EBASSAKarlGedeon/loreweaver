import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluateFormula, validateFormula, FORMULA_EXAMPLES } from '../../public/scripts/extensions/wayfarer/src/formula.js';

test('formula evaluates arithmetic with precedence and unary signs', () => {
    assert.equal(evaluateFormula('2 + 3 * 4'), 14);
    assert.equal(evaluateFormula('(2 + 3) * 4'), 20);
    assert.equal(evaluateFormula('-5 + 2'), -3);
    assert.equal(evaluateFormula('10 % 4'), 2);
    assert.equal(evaluateFormula('1.5 * 2'), 3);
});

test('formula reads variables and helper functions', () => {
    const context = { level: 4, xp: 100, hp_max: 30, cur: 7 };
    assert.equal(evaluateFormula('80 + level * 20', context), 160);
    assert.equal(evaluateFormula('min(200, 40 + xp * 0.5)', context), 90);
    assert.equal(evaluateFormula('floor(hp_max / 2)', context), 15);
    assert.equal(evaluateFormula('clamp(cur + 30, 0, 20)', context), 20);
    assert.equal(evaluateFormula('level', context), 4);
});

test('formula refuses unknown variables and unsafe syntax', () => {
    assert.throws(() => evaluateFormula('missing + 1'), /Unknown variable/);
    assert.throws(() => evaluateFormula('1 / 0'), /Division by zero/);
    assert.throws(() => evaluateFormula('this.value'), /Unexpected character/);
    assert.throws(() => evaluateFormula('window.alert(1)'), /Unexpected character/);
    assert.throws(() => evaluateFormula('1 +'), /Formula ends unexpectedly/);
    assert.throws(() => evaluateFormula('1 2'), /Unexpected token/);
});

test('formula limits input length and non-finite results', () => {
    assert.throws(() => evaluateFormula('1'.repeat(161)), /too long/);
    assert.throws(() => evaluateFormula('max(1, 2) + min()'), /needs an argument/);
    assert.throws(() => evaluateFormula('1e3'), /Unexpected token/);
});

test('validateFormula checks grammar without requiring live variables', () => {
    assert.deepEqual(validateFormula('80 + level * 20'), { ok: true, error: '' });
    assert.deepEqual(validateFormula(''), { ok: true, error: '' });
    assert.equal(validateFormula('1 +').ok, false);
    assert.match(validateFormula('1 +').error, /ends unexpectedly/);
    assert.equal(validateFormula('unknownFn(1)').ok, false);
});

test('every formula example evaluates with a representative sheet', () => {
    const context = { level: 3, xp: 120, hp_max: 30 };
    const values = FORMULA_EXAMPLES.map(example => evaluateFormula(example.formula, context));
    assert.deepEqual(values, [140, 100, 15]);
});
