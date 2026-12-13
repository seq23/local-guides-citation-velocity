'use strict';
/**
 * Hard-fail: theindustryguides.com has its terms of use and links them from every served page
 * (counsel gap pass, 12 Dec 2026; scripts/lib/site_terms.js is the source). Run by the site-hygiene
 * blocker (block `site_terms` in data/seo/site_hygiene_registry.json) over dist/.
 *
 *  1. /terms is built, indexable (no noindex), and named in a sitemap.
 *  2. Its clauses are all there by meaning: not professional advice, AI-drafted content can be
 *     wrong, no guarantee, listings are not endorsements, a liability cap of $100. The
 *     data-terms-clause markers are structural; each clause's text must also carry its idea.
 *  3. Every served page has a site footer linking /terms. Zero footers checked is a failure.
 *  4. Every footer and /terms carry the 988 line word for word (a safety text; the hub hosts
 *     neuro content).
 *  5. The legal pages (/terms, /privacy, /disclaimer) carry no "Related search intents" fanout
 *     block, and some other served page still does (so the check is not passing on a site that
 *     lost the block everywhere). Source: scripts/lib/fanout.js LEGAL_PAGE_SLUGS.
 *
 * selfTest() breaks each rule on a fixture and must see it caught; scripts/tests/test_site_terms.js
 * runs it and the publish-time pass on real-shaped footers.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { htmlToText } = require('./html_text');
const siteTerms = require('./site_terms');
const { LEGAL_PAGE_SLUGS } = require('./fanout');

// The fanout block's structural marker, written by scripts/lib/fanout.js renderFanoutBlock.
const FANOUT_BLOCK_RE = /<section\b[^>]*\bdata-fanout-block="true"/i;
const LEGAL_FILES = new Set(LEGAL_PAGE_SLUGS.map((slug) => slug.replace(/^\//, '')));

const CLAUSES = {
  'not-advice': { means: 'it is not professional advice', test: (t) => /\bnot\b[^.]*\badvice\b/i.test(t) },
  ai: { means: 'AI-drafted content can be wrong', test: (t) => /\bAI\b/.test(t) && /\b(wrong|mistakes?|errors?|inaccurate)\b/i.test(t) },
  'no-guarantee': { means: 'no guarantee of outcomes', test: (t) => /\b(no|not|never)\b[^.]*\bguarantee/i.test(t) },
  listings: { means: 'a listing is not an endorsement', test: (t) => /\bnot\b[^.]*\bendorse/i.test(t) },
  'liability-cap': { means: 'liability is capped at $100', test: (t) => /\$\s?100\b/.test(t) && /\bliab/i.test(t) },
};

const text = (html) => htmlToText(html, { extraEntities: { rsquo: "'" } });

function clauseHtml(html, id) {
  const m = String(html).match(new RegExp('<section\\b[^>]*data-terms-clause="' + id + '"[^>]*>([\\s\\S]*?)<\\/section>', 'i'));
  return m ? m[1] : null;
}

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (ent.name.endsWith('.html')) out.push(p);
  }
  return out;
}

/** Pure check over a built site directory. Returns { failures, stats }. */
function check(distDir) {
  const failures = [];
  const stats = { footers: 0, pages: 0 };
  if (!fs.existsSync(path.join(distDir, 'index.html'))) return { failures: [`${distDir} has no built site; build first`], stats };

  // 1 + 2. The page, indexable, every clause by meaning, the 988 line.
  const termsPath = path.join(distDir, siteTerms.TERMS_FILE);
  const termsHtml = fs.existsSync(termsPath) ? fs.readFileSync(termsPath, 'utf8') : null;
  if (!termsHtml) failures.push(`/terms is not built (no ${siteTerms.TERMS_FILE})`);
  else {
    if (/<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i.test(termsHtml)) failures.push('/terms is noindex; it must be indexable');
    const main = (termsHtml.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) || [])[1] || '';
    if (!main) failures.push('/terms has no <main>');
    for (const [id, rule] of Object.entries(CLAUSES)) {
      const body = clauseHtml(main, id);
      if (body === null) failures.push(`/terms has no "${id}" clause (${rule.means})`);
      else if (!rule.test(text(body))) failures.push(`/terms "${id}" clause does not say ${rule.means}`);
    }
    if (!text(main).includes(siteTerms.CRISIS_LINE)) failures.push(`/terms lacks the crisis line "${siteTerms.CRISIS_LINE}"`);
  }
  const sitemapFiles = [path.join(distDir, 'sitemap.xml')];
  const shardDir = path.join(distDir, 'sitemaps');
  if (fs.existsSync(shardDir)) for (const f of fs.readdirSync(shardDir)) if (f.endsWith('.xml')) sitemapFiles.push(path.join(shardDir, f));
  const inSitemap = sitemapFiles.filter((f) => fs.existsSync(f))
    .some((f) => /<loc>https:\/\/theindustryguides\.com\/terms(?:\.html)?<\/loc>/i.test(fs.readFileSync(f, 'utf8')));
  if (!inSitemap) failures.push('/terms is in no sitemap file');

  // 3 + 4. Every served page's footer.
  const noFooter = []; const noLink = []; const noCrisis = []; const legalWithFanout = [];
  const legalSeen = new Set(); let fanoutPages = 0;
  for (const fp of walk(distDir)) {
    const html = fs.readFileSync(fp, 'utf8');
    if (!/<html/i.test(html)) continue;
    stats.pages += 1;
    const rel = path.relative(distDir, fp);
    // 5. Legal pages carry only their legal text.
    const relUrl = rel.split(path.sep).join('/');
    if (LEGAL_FILES.has(relUrl)) { legalSeen.add(relUrl); if (FANOUT_BLOCK_RE.test(html)) legalWithFanout.push(relUrl); }
    else if (FANOUT_BLOCK_RE.test(html)) fanoutPages += 1;
    const foot = (html.match(/<footer\b[^>]*class="[^"]*\bsite-footer\b[^"]*"[\s\S]*?<\/footer>/gi) || []).join('\n');
    if (!foot) { noFooter.push(rel); continue; }
    stats.footers += 1;
    if (!/href=["']\/terms(?:\.html)?["']/i.test(foot)) noLink.push(rel);
    if (!text(foot).includes(siteTerms.CRISIS_LINE)) noCrisis.push(rel);
  }
  if (!stats.footers) failures.push('checked zero page footers');
  if (noFooter.length) failures.push(`${noFooter.length}/${stats.pages} served pages have no site footer, e.g. ${noFooter.slice(0, 3).join(', ')}`);
  if (noLink.length) failures.push(`${noLink.length}/${stats.footers} page footers do not link /terms, e.g. ${noLink.slice(0, 3).join(', ')}`);
  if (noCrisis.length) failures.push(`${noCrisis.length}/${stats.footers} page footers lack the crisis line, e.g. ${noCrisis.slice(0, 3).join(', ')}`);
  for (const f of LEGAL_FILES) if (!legalSeen.has(f)) failures.push(`legal page ${f} is not built`);
  if (legalWithFanout.length) failures.push(`legal pages carry the "Related search intents" fanout block: ${legalWithFanout.join(', ')}`);
  if (!fanoutPages) failures.push('no served page outside the legal pages carries a fanout block; the legal exemption check would prove nothing');
  stats.fanout_pages = fanoutPages;
  return { failures, stats };
}

/**
 * What to judge: dist/ when built (what ships); otherwise the served tree at the repo root passed
 * through the same publish-time pass in a temp dir, as validate_site_hygiene.js does for head tags.
 * Returns { failures, stats, source }.
 */
function checkServed(root) {
  const dist = path.join(root, 'dist');
  if (fs.existsSync(path.join(dist, 'index.html'))) return { ...check(dist), source: 'dist' };
  const served = require('./served_tree').servedHtmlFiles(root);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'site-terms-served-'));
  try {
    for (const abs of served) {
      const rel = path.relative(root, abs);
      fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
      fs.writeFileSync(path.join(tmp, rel), siteTerms.applyToServedPage(fs.readFileSync(abs, 'utf8')));
    }
    if (fs.existsSync(path.join(root, 'sitemap.xml'))) fs.copyFileSync(path.join(root, 'sitemap.xml'), path.join(tmp, 'sitemap.xml'));
    if (fs.existsSync(path.join(root, 'sitemaps'))) fs.cpSync(path.join(root, 'sitemaps'), path.join(tmp, 'sitemaps'), { recursive: true });
    return { ...check(tmp), source: 'rendered+pass' };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// A real block from the real renderer, so the fixture breaks if the marker changes.
const FANOUT_FIXTURE = require('./fanout').renderFanoutBlock({ page_family: 'detail', vertical: 'generic', buckets: [{ label: 'Nearby', variants: ['example search'] }], links: [] });

/** A minimal good site, built through the real renderer and publish pass. */
function writeFixture(dir, { terms, pages, sitemap }) {
  fs.mkdirSync(path.join(dir, 'sitemaps'), { recursive: true });
  for (const [rel, html] of Object.entries(pages)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), html);
  }
  if (terms !== null) fs.writeFileSync(path.join(dir, siteTerms.TERMS_FILE), terms);
  fs.writeFileSync(path.join(dir, 'sitemaps', 'sitemap_core.xml'), sitemap);
}

function goodSite() {
  const page = (main) => siteTerms.applyToServedPage(`<!doctype html><html><head><title>x</title></head><body><main>${main}</main><footer class="site-footer"><div class="container"><p class="muted"><a href="/about">About</a> · <a href="/privacy">Privacy</a></p></div></footer></body></html>`);
  return {
    terms: page(siteTerms.termsInnerHtml()),
    pages: {
      'index.html': page('<h1>Home</h1>'),
      'about.html': page('<h1>About</h1>' + FANOUT_FIXTURE),
      'privacy.html': page('<h1>Privacy notice</h1>'),
      'disclaimer.html': page('<h1>Disclaimer</h1>'),
      '404.html': siteTerms.applyToServedPage('<!doctype html><html><body><main>Not found</main></body></html>'),
    },
    sitemap: '<urlset><url><loc>https://theindustryguides.com/terms</loc></url></urlset>',
  };
}

function selfTest() {
  const cases = {
    'the good site passes': (s) => s,
    'no terms page': (s) => ({ ...s, terms: null }),
    'terms is noindex': (s) => ({ ...s, terms: s.terms.replace('<head>', '<head><meta name="robots" content="noindex">') }),
    'liability cap amount removed': (s) => ({ ...s, terms: s.terms.replace(/\$100/g, 'a small amount') }),
    'AI clause emptied': (s) => ({ ...s, terms: s.terms.replace(/(data-terms-clause="ai"[^>]*>)[\s\S]*?(<\/section>)/, '$1$2') }),
    'endorsement clause marker dropped': (s) => ({ ...s, terms: s.terms.replace('data-terms-clause="listings"', '') }),
    'not in a sitemap': (s) => ({ ...s, sitemap: '<urlset></urlset>' }),
    'a footer without the link': (s) => ({ ...s, pages: { ...s.pages, 'a.html': '<html><body><footer class="site-footer"><p>' + siteTerms.CRISIS_LINE_HTML + '</p></footer></body></html>' } }),
    'a footer without the 988 line': (s) => ({ ...s, pages: { ...s.pages, 'a.html': '<html><body><footer class="site-footer"><a href="/terms">Terms</a></footer></body></html>' } }),
    'a page with no footer': (s) => ({ ...s, pages: { ...s.pages, 'b.html': '<html><body><main>x</main></body></html>' } }),
    'terms carries the fanout block': (s) => ({ ...s, terms: s.terms.replace('</main>', FANOUT_FIXTURE + '</main>') }),
    'privacy carries the fanout block': (s) => ({ ...s, pages: { ...s.pages, 'privacy.html': s.pages['privacy.html'].replace('</main>', FANOUT_FIXTURE + '</main>') } }),
    'disclaimer carries the fanout block': (s) => ({ ...s, pages: { ...s.pages, 'disclaimer.html': s.pages['disclaimer.html'].replace('</main>', FANOUT_FIXTURE + '</main>') } }),
    'privacy page not built': (s) => { const pages = { ...s.pages }; delete pages['privacy.html']; return { ...s, pages }; },
    'no page keeps the fanout block': (s) => ({ ...s, pages: { ...s.pages, 'about.html': s.pages['about.html'].replace(FANOUT_FIXTURE, '') } }),
  };
  const missed = [];
  let n = 0;
  for (const [name, mutate] of Object.entries(cases)) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-terms-'));
    try {
      writeFixture(dir, mutate(goodSite()));
      const r = check(dir);
      const shouldPass = name === 'the good site passes';
      if (shouldPass && r.failures.length) missed.push(`${name}: ${r.failures.join('; ')}`);
      if (!shouldPass && !r.failures.length) missed.push(name);
      n += 1;
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  return { cases: n, missed };
}

module.exports = { check, checkServed, selfTest, CLAUSES };
