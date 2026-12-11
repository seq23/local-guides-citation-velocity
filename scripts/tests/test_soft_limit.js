'use strict';
// Her rule no-petty-tests (6 Dec 2026): a size or count of our own text never fails;
// it warns within 10% of its limit or past it. Only a missing value (0, NaN) fails.
const test = require('node:test');
const assert = require('node:assert');
const { softMin, softMax, missing, selfTest } = require('../lib/soft_limit');

function warnings(fn) {
  const seen = [];
  const original = console.warn;
  console.warn = (line) => seen.push(String(line));
  try { return { result: fn(), seen }; } finally { console.warn = original; }
}

test('a ceiling of 100: 89 is quiet, 90 and 100 warn, far past still only warns', () => {
  assert.strictEqual(softMax(89, 100, 'x'), 'ok');
  for (const v of [90, 100, 100000]) {
    const { result, seen } = warnings(() => softMax(v, 100, 'answer words'));
    assert.strictEqual(result, 'warn');
    assert.strictEqual(seen.length, 1);
    assert.match(seen[0], /^SOFT LIMIT answer words: /);
  }
});

test('a floor of 100: 111 is quiet, 110 and 1 warn, never fail', () => {
  const quiet = warnings(() => softMin(111, 100, 'x'));
  assert.strictEqual(quiet.result, 'ok');
  assert.strictEqual(quiet.seen.length, 0);
  for (const v of [110, 100, 1]) {
    const { result, seen } = warnings(() => softMin(v, 100, 'section words'));
    assert.strictEqual(result, 'warn');
    assert.strictEqual(seen.length, 1);
  }
});

test('0, NaN, undefined and a string are missing: the one hard fail', () => {
  for (const v of [0, NaN, undefined, null, '120', -3]) {
    assert.strictEqual(missing(v), true, `missing(${String(v)})`);
    assert.strictEqual(softMin(v, 100, 'x'), 'missing');
    assert.strictEqual(softMax(v, 100, 'x'), 'missing');
  }
  assert.strictEqual(missing(1), false);
});

test('quiet mode returns the verdict without printing', () => {
  const { result, seen } = warnings(() => softMin(50, 100, 'x', { quiet: true }));
  assert.strictEqual(result, 'warn');
  assert.strictEqual(seen.length, 0);
});

test('the built-in fixture the validators run holds', () => {
  assert.deepStrictEqual(selfTest(), []);
});
