#!/usr/bin/env node
'use strict';
/**
 * Behaviour pins for the hub's terms of use (scripts/lib/site_terms.js) and its check
 * (scripts/lib/site_terms_check.js). Run by validate_site_hygiene.js (block site_terms) and as its
 * own step in .github/workflows/validate-repo.yml. Prints "site_terms: N behaviour pins pass".
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const t = require('../lib/site_terms');
const { selfTest, CLAUSES } = require('../lib/site_terms_check');

const ROOT = path.resolve(__dirname, '..', '..');
let pins = 0;
function pin(name, fn) {
  try { fn(); pins += 1; } catch (e) { console.error(`FAIL ${name}: ${e.message}`); process.exitCode = 1; }
}

const linkCount = (html) => (html.match(/href="\/terms"/g) || []).length;
const crisisCount = (html) => html.split(t.CRISIS_MARKER).length - 1;

pin('the page body fills every token and carries each clause and the 988 line', () => {
  const html = t.termsInnerHtml();
  assert.ok(!/%%[A-Z_]+%%/.test(html), 'a token is left unfilled');
  for (const id of Object.keys(CLAUSES)) assert.ok(html.includes(`data-terms-clause="${id}"`), `clause ${id} missing`);
  assert.ok(html.includes(t.CRISIS_LINE), '988 line missing');
  assert.ok(html.includes('mailto:hello@theindustryguides.com'), 'generic contact missing');
});

pin('an unfilled token in the shared wording throws instead of shipping raw', () => {
  const terms = t.loadTerms();
  assert.throws(() => t.termsInnerHtml({ ...terms, main_html: terms.main_html + '<p>%%NEW_TOKEN%%</p>' }), /unfilled token/);
});

pin('the dotted footer line (layout, insight head) gains " · Terms" and the 988 line inside its container', () => {
  const before = '<html><body><footer class="site-footer"><div class="container"><p class="muted"><a href="/about">About</a> · <a href="/privacy">Privacy</a></p></div></footer></body></html>';
  const after = t.applyToServedPage(before);
  assert.ok(after.includes('<a href="/privacy">Privacy</a> · <a href="/terms"'), after);
  assert.strictEqual(linkCount(after), 1);
  assert.ok(/data-crisis-line="true">[\s\S]*<\/div><\/footer>/.test(after), 'crisis line not inside the container');
});

pin('the umbrella homepage row gains a sibling link and a centred 988 line', () => {
  const before = '<html><body><footer class="site-footer uh-footer"><div class="uh-wrap uh-footer-row"><a href="/disclaimer">Disclaimer</a>\n      <a href="/privacy">Privacy</a>\n      <a href="mailto:x">Contact</a></div><p class="uh-wrap">by</p>\n  </footer></body></html>';
  const after = t.applyToServedPage(before);
  assert.strictEqual(linkCount(after), 1);
  assert.ok(!after.includes('Privacy</a> · '), 'umbrella row must not get a dot separator');
  assert.ok(after.includes(t.FOOTER_CRISIS_UH_HTML), 'crisis line not centred with uh-wrap');
});

pin('a page with no footer (404, insights index) gets one with the link and the 988 line', () => {
  const after = t.applyToServedPage('<!doctype html><html><body><main>Not found</main></body></html>');
  assert.ok(/<footer class="site-footer"[^>]*>[\s\S]*href="\/terms"[\s\S]*<\/footer><\/body>/.test(after), after);
  assert.strictEqual(crisisCount(after), 1);
});

pin('the pass is idempotent and leaves a page that already links /terms alone', () => {
  const once = t.applyToServedPage('<html><body><footer class="site-footer"><div class="container"><p><a href="/privacy">Privacy</a></p></div></footer></body></html>');
  assert.strictEqual(t.applyToServedPage(once), once);
  const born = `<html><body><footer class="site-footer"><p>${t.FOOTER_LINK_HTML}</p>${t.FOOTER_CRISIS_HTML}</footer></body></html>`;
  assert.strictEqual(t.applyToServedPage(born), born);
});

pin('a non-HTML file passes through untouched', () => {
  assert.strictEqual(t.applyToServedPage('{"a":1}'), '{"a":1}');
});

pin('the wording is the guide sites\' file: same five clauses and the $100 cap', () => {
  const terms = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'terms', 'terms.json'), 'utf8'));
  assert.strictEqual(terms.route, '/terms/');
  assert.ok(/\$100/.test(terms.main_html));
  assert.strictEqual((terms.main_html.match(/data-terms-clause="/g) || []).length, 6, 'five clauses plus contact');
});

pin('the check catches every hostile fixture and passes the good site', () => {
  const r = selfTest();
  assert.deepStrictEqual(r.missed, []);
  assert.ok(r.cases >= 15);
});

pin('the build gives legal pages no "Related search intents" block and keeps it on other pages', () => {
  const fanout = require('../lib/fanout');
  const page = '<main><h1 class="h1">Title</h1><p class="muted">Deck.</p><section class="card">Body</section></main>';
  const render = (slug, title) => fanout.injectFanoutIntoHtml(page, fanout.buildFanoutData({ slug, title, description: title, vertical: 'generic', surface: 'utility' }));
  const hasBlock = (html) => /data-fanout-block="true"/.test(html);
  for (const slug of ['/terms.html', '/privacy.html', '/disclaimer.html']) {
    const data = fanout.buildFanoutData({ slug, title: 'Legal page', vertical: 'generic', surface: 'utility' });
    assert.strictEqual(data.page_family, 'legal', `${slug} is not read as a legal page`);
    assert.ok(!hasBlock(render(slug, 'Legal page')), `${slug} still gets the block`);
    // A block left from an earlier build is taken out, not kept.
    const stale = page.replace('</main>', fanout.renderFanoutBlock({ buckets: [{ label: 'x', variants: ['y'] }], links: [] }) + '</main>');
    assert.ok(!hasBlock(fanout.injectFanoutIntoHtml(stale, data)), `${slug} keeps a stale block`);
  }
  assert.ok(hasBlock(render('/about.html', 'About The Industry Guides')), 'a normal utility page lost its block');
  assert.ok(hasBlock(render('/dentistry/what-is-a-crown/', 'What is a dental crown')), 'a guide page lost its block');
});

pin('the built outputs list no search intents for legal pages: release clusters and llms-full.txt', () => {
  const legal = ['/terms.html', '/privacy.html', '/disclaimer.html'];
  const clusters = JSON.parse(fs.readFileSync(path.join(ROOT, 'releases', 'fanout_query_clusters.generic.json'), 'utf8'));
  const slugs = (Array.isArray(clusters) ? clusters : []).map((c) => c.slug);
  assert.ok(slugs.length > 0, 'the generic cluster file is empty; nothing was checked');
  for (const slug of legal) assert.ok(!slugs.includes(slug), `${slug} is in the release fanout clusters`);
  assert.ok(slugs.includes('/about.html'), 'a normal page left the release fanout clusters');
  const llms = fs.readFileSync(path.join(ROOT, 'llms-full.txt'), 'utf8');
  for (const slug of legal) assert.ok(!llms.includes(`theindustryguides.com${slug} answers:`), `llms-full.txt maps queries to ${slug}`);
  assert.ok(llms.includes('theindustryguides.com/about.html answers:'), 'a normal page lost its llms-full.txt mapping');
});

if (process.exitCode) process.exit(process.exitCode);
console.log(`site_terms: ${pins} behaviour pins pass`);
