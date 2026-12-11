'use strict';

/**
 * The one rule every size or count of OUR OWN text follows in this repo (her rule
 * no-petty-tests, 6 Dec 2026, which replaces the 2 Nov 2026 "fails only below 75%
 * of the floor" ruling): "A count or size of our own text never fails a build; at
 * most it warns with 10%+ cushion. Hard limits only where an outside system or she
 * set the number."
 *
 *   - Below a floor or past a ceiling NEVER fails. When a value is within 10% of
 *     its limit, or past it, one `SOFT LIMIT <label>: ...` warning is printed so a
 *     drift is seen without a red build.
 *   - The only failure is a value that is missing: 0, empty, NaN or not a number.
 *     That is Rule 0 (an empty page or section is broken output, not a near miss),
 *     so callers turn the 'missing' result into a hard error.
 *
 * Hard limits (an outside system's number such as the 2,000-line _redirects cap, a
 * number she set, a clip the generator applies, a Rule 0 inventory floor) stay
 * plain throws and never come through here.
 *
 * softMin / softMax return 'missing' | 'warn' | 'ok'. Pass { quiet: true } from a
 * loop over thousands of pages and print one summary line from the counts instead.
 */

const CUSHION = 0.1;

/** A value that cannot count as present: 0, empty, NaN, not a finite number. */
function missing(value) {
  return typeof value !== 'number' || !Number.isFinite(value) || value <= 0;
}

function report(label, message, quiet) {
  if (!quiet) console.warn(`SOFT LIMIT ${label}: ${message} (a warning, never a failure: no-petty-tests)`);
  return 'warn';
}

/** A floor: 'missing' when absent, 'warn' when under min * 1.1, else 'ok'. */
function softMin(value, min, label, { quiet = false } = {}) {
  if (missing(value)) return 'missing';
  if (value < min) return report(label, `${value} is under the soft floor of ${min}`, quiet);
  if (value <= min * (1 + CUSHION)) return report(label, `${value} is within 10% of the soft floor of ${min}`, quiet);
  return 'ok';
}

/** A ceiling: 'missing' when absent, 'warn' when at or over max * 0.9, else 'ok'. */
function softMax(value, max, label, { quiet = false } = {}) {
  if (missing(value)) return 'missing';
  if (value > max) return report(label, `${value} is past the soft ceiling of ${max}`, quiet);
  if (value >= max * (1 - CUSHION)) return report(label, `${value} is within 10% of the soft ceiling of ${max}`, quiet);
  return 'ok';
}

/**
 * Fixture proof the rule holds; validators call it so a regression in the helper
 * turns their own run red. Returns a list of broken cases (empty = holds).
 */
function selfTest() {
  const broken = [];
  const q = { quiet: true };
  const cases = [
    // [fn, value, limit, expected]
    [softMax, 89, 100, 'ok'], [softMax, 90, 100, 'warn'], [softMax, 100, 100, 'warn'], [softMax, 5000, 100, 'warn'],
    [softMin, 111, 100, 'ok'], [softMin, 110, 100, 'warn'], [softMin, 1, 100, 'warn'],
    [softMin, 0, 100, 'missing'], [softMin, NaN, 100, 'missing'], [softMin, undefined, 100, 'missing'], [softMin, '120', 100, 'missing'],
    [softMax, 0, 100, 'missing'], [softMax, NaN, 100, 'missing']
  ];
  for (const [fn, v, limit, want] of cases) {
    const got = fn(v, limit, 'self-test', q);
    if (got !== want) broken.push(`${fn.name}(${String(v)}, ${limit}) should be ${want}, got ${got}`);
  }
  return broken;
}

module.exports = { CUSHION, missing, softMin, softMax, selfTest };
