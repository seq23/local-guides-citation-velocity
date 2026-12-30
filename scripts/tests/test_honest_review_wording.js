'use strict';
/** No person reviews these pages: the old wording is rewritten, honest wording is left alone. */
const assert = require('assert');
const { scrubText, scrubHtml, reviewClaims } = require('../lib/honest_review_wording');

const text = [
  ['National Institute of Mental Health — undefined.', 'National Institute of Mental Health.'],
  ['Primary-source set reviewed 2026-06-19: Congress.gov', 'Primary-source links recorded 2026-06-19: Congress.gov'],
  ['Alabama authority path reviewed 2026-06-19: CMS', 'Alabama authority path recorded 2026-06-19: CMS'],
  ['The source set was reviewed on 2026-06-19.', 'The source links were recorded on 2026-06-19.'],
  ['National Institute of Mental Health; reviewed 2026-06-19', 'National Institute of Mental Health'],
  ['CMS (Reviewed 2026-06-19)', 'CMS'],
  ['a year. Reviewed 2026-06-19.</p>', 'a year.</p>'],
  ['Sources reviewed 2026-06-19.', 'Sources recorded 2026-06-19.'],
  ['<td>Reviewed September 2026 — The Industry Guides Editorial Team</td>', '<td>Updated September 2026 — The Industry Guides Editorial Team</td>'],
  ['>Last reviewed September 2026 — x', '>Last updated September 2026 — x'],
  ['script — reviewed by [name], [credential], updated 2026</h2>', 'script</h2>'],
];
for (const [before, after] of text) {
  assert.notStrictEqual(reviewClaims(before).length, 0, `not seen as a claim: ${before}`);
  assert.strictEqual(scrubText(before), after);
  assert.deepStrictEqual(reviewClaims(after), [], after);
}

const html = [
  ['<section class="card dated-fact"><div class="badge">Reviewed source fact</div><p>Primary-source set reviewed 2026-06-19.</p></section>', ''],
  ['<div class="badge">Reviewed source fact</div>', '<div class="badge">Source fact</div>'],
  ['<p class="x" data-review-date="true">Last reviewed: <time datetime="2026-08-26">', '<p class="x" data-review-date="true">Last updated: <time datetime="2026-08-26">'],
  ['<p class="recommendation-summary__answer">Last reviewed: 2026-08-26</p>', '<p class="recommendation-summary__answer">Last updated: 2026-08-26</p>'],
  ['<p class="muted small">Editorial review date: 2026-06-19</p>', ''],
  ['{"a":1,"lastReviewed":"2026-11-17"}', '{"a":1}'],
  ['{"lastReviewed":"2026-11-17","a":1}', '{"a":1}'],
  ['Dates change. High-risk state and regulated-source pages are rechecked before substantive release and at least every 90 days; other pages follow their source-specific recheck policy. A stale page', 'Dates change. A stale page'],
];
for (const [before, after] of html) assert.strictEqual(scrubHtml(before), after);

// Advice to the reader about reviewing things is not a claim about us.
for (const fine of ['Highly Reviewed Dentists Near Me', 'before labs are reviewed', 'List the source links reviewed, records the date 2026-06-19', 'Verify what you reviewed by phone']) {
  assert.strictEqual(scrubHtml(fine), fine);
}
console.log(`honest review wording: ${text.length + html.length} rewrites hold`);
