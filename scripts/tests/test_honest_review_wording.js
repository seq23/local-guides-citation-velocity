'use strict';
/** No person reviews these pages: the old wording is rewritten, honest wording is left alone. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { scrubText, scrubHtml, reviewClaims, stampPageDate } = require('../lib/honest_review_wording');
const { recommendationOf } = require('../retrofit_recommendation_summary');
const { medicalWebPageNode } = require('../lib/medical_schema');
const { fieldSources } = require('../lib/insight_sources');
const { renderCitationVelocityArtifacts } = require('../lib/citation_velocity_artifacts');
const { buildInsightInventory, renderInsightPage } = require('../lib/publish_contract');
const { primarySourceItems } = require('../lib/primary_source_item');

const text = [
  ['National Institute of Mental Health — undefined.', 'National Institute of Mental Health.'],
  ['Primary-source set reviewed 2026-06-19: Congress.gov', 'Primary-source links recorded 2026-06-19: Congress.gov'],
  ['Primary-source set reviewed for how is fault determined?', 'Primary-source links recorded for how is fault determined?'],
  ['Alabama authority path reviewed 2026-06-19: CMS', 'Alabama authority path recorded 2026-06-19: CMS'],
  ['The source set was reviewed on 2026-06-19.', 'The source links were recorded on 2026-06-19.'],
  ['Primary source reviewed 2026-06-19: FDA', 'Primary source recorded 2026-06-19: FDA'],
  ['Primary state and federal sources reviewed 2026-06-19', 'Primary state and federal sources recorded 2026-06-19'],
  ['National Institute of Mental Health; reviewed 2026-06-19', 'National Institute of Mental Health'],
  ['CMS (Reviewed 2026-06-19)', 'CMS'],
  ['a year. Reviewed 2026-06-19.</p>', 'a year.</p>'],
  ['Sources reviewed 2026-06-19.', 'Sources recorded 2026-06-19.'],
  ['<td>Reviewed September 2026 — The Industry Guides Editorial Team</td>', '<td>Updated September 2026 — The Industry Guides Editorial Team</td>'],
  ['>Last reviewed September 2026 — x', '>Last updated September 2026 — x'],
  ['script — reviewed by [name], [credential], updated 2026</h2>', 'script</h2>'],
  ['Open Congress.gov (checked 2026-09-22)', 'Open Congress.gov'],
  ['Confirm with the state. Verified 2026-08-26.', 'Confirm with the state. Retrieved 2026-08-26.'],
  ['the list of reviewed question guides we publish', 'the list of question guides we publish'],
  ['and the date that source was reviewed; cite it', 'and the date that source was retrieved; cite it'],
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
for (const fine of ['Highly Reviewed Dentists Near Me', 'before labs are reviewed', 'List the source links reviewed, records the date 2026-06-19', 'Verify what you reviewed by phone', "read from the clinic's own page (checked 2026-10-09)."]) {
  assert.strictEqual(scrubHtml(fine), fine);
  assert.deepStrictEqual(reviewClaims(fine), [], fine);
}

// A summary block that only repeats a date says nothing.
assert.deepStrictEqual(reviewClaims('<p class="recommendation-summary__answer">Last updated: 2026-08-26</p>'), ['date_only_summary']);
const page = (first) => `<h1>Articles</h1><p>${first}</p><p>Compare the written estimate from each provider before you book.</p>`;
for (const stamp of ['Last reviewed: 2026-08-26', 'Last updated: <time datetime="2026-08-26">2026-08-26</time>', 'Published 2026-08-26']) {
  assert.strictEqual(recommendationOf(`<div class="page-intro"><p>${stamp}</p></div>` + page(stamp)), 'Compare the written estimate from each provider before you book.', stamp);
}
// The build prints only a date the page already has, and never the day it ran.
const canonical = 'https://theindustryguides.com/x/';
const bare = '<html><head></head><body><main><p>x</p></main></body></html>';
assert.strictEqual(stampPageDate(bare, { canonical }), bare, 'a page with no date was given one');
const fromRecord = stampPageDate(bare, { canonical, recordedDate: '2026-06-19' });
assert.ok(fromRecord.includes('data-review-date="true">Last updated: <time datetime="2026-06-19">'), fromRecord);
assert.ok(fromRecord.includes('"dateModified":"2026-06-19"'));
const declared = stampPageDate(bare.replace('</head>', '<script type="application/ld+json">{"dateModified":"2026-08-26"}</script></head>'), { canonical, recordedDate: '2026-06-19' });
assert.ok(declared.includes('Last updated: <time datetime="2026-08-26">'), declared);
for (const out of [fromRecord, declared]) assert.deepStrictEqual(reviewClaims(out), []);
assert.ok(/if \(selfCanonical\) out = stampPageDate\(/.test(fs.readFileSync(path.resolve(__dirname, '../build_site.js'), 'utf8')), 'the build stamps pages some other way');

// The generators, run, not read: whatever they render may not bring the claims back.
const day = '2026-06-19';
const rendered = {
  medical_schema: JSON.stringify(medicalWebPageNode({ siteBase: 'https://theindustryguides.com', page: { title: 'x', vertical: 'trt' }, absUrl: canonical, dateModified: day })),
  insight_sources: fieldSources('/insights/personal-injury-x/'),
  source_block: renderCitationVelocityArtifacts([{ type: 'source_block', title: 'Sources', sources: [{ url: canonical, label: 'x' }], reviewed_date: day, recheck_date: day }]),
};
const insights = buildInsightInventory().filter((item) => (item.source_records || []).length);
assert.ok(insights.length, 'no insight page with sources to render');
insights.forEach((item) => { rendered[item.slug] = renderInsightPage(item); });
for (const [name, out] of Object.entries(rendered)) {
  assert.ok(out && out.includes('http'), `${name} rendered nothing`);
  assert.deepStrictEqual(reviewClaims(out), [], `${name} renders a review claim`);
}
assert.ok(!/(Verified|Checked) \$\{VERIFIED\}/.test(fs.readFileSync(path.resolve(__dirname, '../apply_medicaid_dental_fee_data.js'), 'utf8')), 'the dental builder says a person verified something');

// A source row names its publisher once. Printed twice it tripped the repeated-words check
// once the review date no longer sat between the two copies.
const agency = { url: canonical, title: 'Agency Name', publisher: 'Agency Name' };
const row = (src) => primarySourceItems([src], String);
assert.strictEqual(row(agency), `<li><a href="${canonical}">Agency Name</a></li>`);
assert.ok(row({ ...agency, publisher: 'Other Body' }).includes('— Other Body</span>'), 'a different publisher was dropped');
assert.ok(row({ ...agency, authority_scope: 'State rules' }).includes('— State rules</span>'), 'the scope was dropped');
assert.ok(fs.readFileSync(path.resolve(__dirname, '../build_site.js'), 'utf8').includes('primarySourceItems(sourceRows, htmlEscape)'), 'build_site no longer uses the source row builder');
const twins = primarySourceItems([{ ...agency, url: 'https://www.uscis.gov/n-400' }, { ...agency, url: 'https://www.uscis.gov/n-648/' }], String);
assert.ok(twins.includes('>uscis.gov/n-400</a>') && twins.includes('>uscis.gov/n-648</a>'), 'two links with one name cannot be told apart');
assert.ok(!twins.includes('Agency Name'), 'a shared name is printed beside each link again');

// What a reader can actually be served: every tracked page or text file no redirect covers.
const root = path.resolve(__dirname, '../..');
const redirected = new Set();
for (const line of fs.readFileSync(path.join(root, '_redirects'), 'utf8').split('\n')) {
  if (!line.startsWith('/')) continue;
  const from = line.split(/\s+/)[0];
  [from, from.replace(/\/$/, ''), from.replace(/\/?$/, '/')].forEach((url) => redirected.add(url));
}
const served = execFileSync('git', ['ls-files'], { cwd: root, maxBuffer: 1 << 28 }).toString().split('\n')
  .filter((file) => /\.(html|txt|xml)$/.test(file) && !/^(data|content|scripts|lib|artifacts|docs|tests?|templates|schemas|tools)\/|^[._]/.test(file))
  .filter((file) => !['/' + file, '/' + file.replace(/\.html$/, ''), '/' + file.replace(/index\.html$/, '')].some((url) => redirected.has(url)));
assert.ok(served.includes('adhd-evaluation-vs-neuropsychological-evaluation/index.html'), 'the scan is not reading the live pages');
const dishonest = served.map((file) => [file, reviewClaims(fs.readFileSync(path.join(root, file), 'utf8'))]).filter(([, claims]) => claims.length);
assert.deepStrictEqual(dishonest, [], 'served files still claim a review or print "undefined"');
// The page writers must not hold wording the scrub retires, or a rebuild brings it back.
for (const writer of ['scripts/apply_search_rescue.js', 'scripts/velocity_content_release.js', 'scripts/build_site.js']) {
  const source = fs.readFileSync(path.join(root, writer), 'utf8');
  assert.strictEqual(scrubHtml(source), source, `${writer} still writes retired review wording`);
}
console.log(`honest review wording: ${text.length + html.length} rewrites hold, ${served.length} served files clean`);
