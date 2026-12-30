'use strict';
/**
 * No person reviews these pages, so nothing on them may say one did.
 *
 * The dates on the source facts are when a link was recorded in the registry and
 * the page stamp is when the page last changed. This module is the one place that
 * rewrites the old "reviewed" wording: the one-off repair of the accepted pages
 * and stored data uses it, and the test uses reviewClaims() to keep it out.
 */

const { declaredDatesInHtml } = require('./frozen_pages');

const D = '\\d{4}-\\d{2}-\\d{2}';
const re = (source) => new RegExp(source, 'g');
const MONTH = '(?:January|February|March|April|May|June|July|August|September|October|November|December) \\d{4}';

// Wording that is the same whether it sits in stored data or in rendered HTML.
const TEXT_RULES = [
  // A missing publisher or title was once printed as a word.
  [/ — undefined(?=[.;<",)])/g, ''],
  [re(` This page was reviewed on ${D}\\.`), ''],
  [re(`Primary-source set reviewed (${D})`), 'Primary-source links recorded $1'],
  [/Primary-source set reviewed for /g, 'Primary-source links recorded for '],
  [re(`(Primary (?:state and federal )?sources?) reviewed (${D})`), '$1 recorded $2'],
  [re(`Editorial framework reviewed (${D})`), 'Editorial framework recorded $1'],
  [re(`authority path reviewed (${D})`), 'authority path recorded $1'],
  [re(`source set was reviewed( on)? (${D})`), 'source links were recorded$1 $2'],
  [re(`source set reviewed (${D})`), 'source links recorded $1'],
  [re(`\\bSources reviewed (${D})`), 'Sources recorded $1'],
  // Month-dated editorial stamps and blank reviewer slots.
  [re(`Last reviewed (${MONTH})`), 'Last updated $1'],
  [re(`Reviewed (${MONTH} — The Industry Guides)`), 'Updated $1'],
  [/ — reviewed by \[name\], \[credential\], updated \d{4}/g, ''],
  [/>Reviewed by<\/h2>/g, '>Script to use</h2>'],
  // A closing "Reviewed D." sentence is only the claim.
  [re(`(?<=[.)]) Reviewed ${D}\\.`), ''],
  // Attribution tails after a source name or link.
  [re(`\\s*(?:—|;) reviewed (?:${D})`), ''],
  [re(`\\s*\\([Rr]eviewed (?:${D})\\)`), ''],
  // "(checked D)" stays only where it dates a page that was really read (the clinic pages).
  [re(`(?<!own page\\s*)\\s*\\(checked (?:${D})\\)`), ''],
  // The fee figures were downloaded on that date; nobody verified them separately.
  [re(`\\bVerified (${D})`), 'Retrieved $1'],
  [/\breviewed question guides/g, 'question guides'],
  [/the date that source was reviewed/g, 'the date that source was retrieved'],
];

function scrubText(value) {
  return TEXT_RULES.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), String(value));
}

const HTML_RULES = [
  // A "source fact" card that lists no source says nothing: drop it.
  [re(`\\s*<section class="card dated-fact"><div class="badge">Reviewed source fact</div><p>Primary-source set reviewed ${D}\\.</p></section>`), ''],
  [/Reviewed source fact/g, 'Source fact'],
  [re(`\\s*<p class="muted">Reviewed ${D}\\. Recheck before each substantive release and at least every 90 days\\.</p>`), ''],
  [re(`\\s*<p class="muted small">Editorial review date: ${D}</p>`), ''],
  [re(`\\s*<p class="muted small">Policy/source recheck due: ${D}</p>`), ''],
  [re(`\\s*<span class="muted">\\(reviewed ${D}\\)</span>`), ''],
  // The stamp keeps its date; it only stops claiming a person read the page.
  [/(data-review-date="true">)Last reviewed: /g, '$1Last updated: '],
  [re(`Last reviewed: (${D})`), 'Last updated: $1'],
  // The methodology page promised a recheck cycle that no person runs.
  [/ High-risk state and regulated-source pages are rechecked before substantive release and at least every 90 days; other pages follow their source-specific recheck policy\./g, ''],
  // Structured data: drop the property, leaving the object valid.
  [re(`,\\s*"lastReviewed":\\s*"[^"]*"(?=\\s*\\})`), ''],
  [re(`"lastReviewed":\\s*"[^"]*",\\s*`), ''],
  [/named and dated next to the claim\./g, 'named next to the claim.'],
];

function scrubHtml(html) {
  return scrubText(HTML_RULES.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), String(html)));
}

// What must not survive anywhere a reader or a search engine can see it.
const CLAIMS = [
  ['review_stamp', /Last reviewed:/],
  ['reviewed_source_badge', /Reviewed source fact/],
  ['reviewed_source_set', /source set (?:was )?reviewed/],
  ['reviewed_on_date', re(`\\b[Rr]eviewed(?: on)? ${D}`)],
  ['schema_last_reviewed', /"lastReviewed"/],
  ['editorial_review_date', /Editorial review date:/],
  ['review_promise', /at least every 90 days|source recheck due:/],
  ['checked_on_date', re(`(?<!own page\\s*)\\(checked ${D}\\)`)],
  ['verified_on_date', re(`\\bVerified ${D}`)],
  ['reviewed_list', /\breviewed question guides/],
  ['reviewed_source_date', /date that source was reviewed/],
  // A date is not a recommendation.
  ['date_only_summary', /recommendation-summary__answer">\s*(?:Last (?:updated|reviewed)|Published):?\s*(?:<time[^>]*>)?\s*\d{4}-/],
  ['undefined_source', /— undefined/],
  ['reviewed_month', re(`[Rr]eviewed ${MONTH}`)],
  ['reviewed_by', /[Rr]eviewed by(?=<| \[)/],
];

function reviewClaims(value) {
  const text = String(value);
  return CLAIMS.filter(([, pattern]) => text.search(pattern) !== -1).map(([name]) => name);
}

// The build may only print a date the page already has: the one it declares, or
// the one recorded for its route. No date, no stamp. Never the day of the build.
function stampPageDate(html, { canonical, recordedDate }) {
  let out = String(html);
  const date = declaredDatesInHtml(out).at(-1) || String(recordedDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return out;
  if (!/data-review-date=(["'])true\1/i.test(out)) {
    const stamp = `<p class="muted small review-date" data-review-date="true">Last updated: <time datetime="${date}">${date}</time></p>`;
    out = out.replace(/<\/main>|<\/body>/i, (close) => `${stamp}\n${close}`);
  }
  if (!/"dateModified"\s*:/.test(out)) {
    const schema = JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebPage', '@id': `${canonical}#page-date`, url: canonical, dateModified: date, publisher: { '@id': 'https://theindustryguides.com/#organization' } });
    out = out.replace(/<\/head>/i, `<script type="application/ld+json">${schema}</script>\n</head>`);
  }
  return out;
}

module.exports = { scrubText, scrubHtml, reviewClaims, stampPageDate };
