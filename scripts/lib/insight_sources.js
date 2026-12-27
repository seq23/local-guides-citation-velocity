'use strict';
// An insight with no source records of its own lists the field's general primary
// references, and says that is what they are. It never claims a review it cannot
// show (Search Readiness q1, 27 Dec 2026: 1,046 insights printed "Source records
// are listed in the repository evidence registry" where the sources should be).
const registry = require('../../data/evidence/source_registry.json');

// Registry id and what a reader will find there (not every record carries a scope).
const BY_ROUTE = [
  [/^\/insights\/personal-injury-/, [['SRC-CORNELL-COMPARATIVE-NEGLIGENCE', 'comparative negligence, how shared fault is treated'], ['SRC-CORNELL-SOL', 'statutes of limitations, the filing deadlines'], ['SRC-CONGRESS-STATE-LEGISLATURES', 'the official website of each state legislature']]],
  [/^\/insights\/dentistry-/, [['SRC-ADA-STATE-DENTAL-BOARDS', 'state dental boards and licensure'], ['SRC-ADA-MOUTHHEALTHY', 'patient information on dental care']]],
  [/^\/insights\/trt-/, [['SRC-FDA-TESTOSTERONE', 'testosterone safety information'], ['SRC-FSMB-STATE-MEDICAL-BOARDS', 'state medical boards, to check a clinician\u2019s license']]],
  [/^\/insights\/neuro-/, [['SRC-ASPPB-LICENSING-BOARDS', 'state psychology boards and license lookup'], ['SRC-NIMH-ADHD', 'ADHD and how it is evaluated']]],
  [/^\/insights\/uscis-/, [['SRC-USCIS-I693', 'Form I-693 and its instructions'], ['SRC-USCIS-CIVIL-SURGEON', 'the official civil surgeon lookup']]],
];
const byId = new Map(registry.sources.map((s) => [s.source_id, s]));
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const PLACEHOLDER = '<p>Source records are listed in the repository evidence registry.</p>';

/** The list that replaces the placeholder, or null for a route with no field. */
function fieldSources(route) {
  const match = BY_ROUTE.find(([pattern]) => pattern.test(String(route || '')));
  if (!match) return null;
  const items = match[1].map(([id, label]) => {
    const source = byId.get(id);
    if (!source) throw new Error(`insight sources: ${id} is not in the evidence registry`);
    return `<li><a href="${esc(source.url)}">${esc(source.publisher)}</a>: ${esc(label)} <span class="muted">(reviewed ${esc(source.retrieved_at)})</span></li>`;
  }).join('');
  return `<p>These are general primary references for this field. They do not back every statement on this page.</p><ul>${items}</ul>`;
}

/** Repairs an insight page built by the earlier template. Idempotent. */
function tidyInsight(html, route) {
  if (!String(route || '').startsWith('/insights/')) return html;
  let next = html
    .replace(/\s*<p class="muted">This page is one literal question in a structured coverage system\.<\/p>/g, '')
    .replace(/ This page uses the atom above as the decision-support unit and routes local action to [a-z0-9.-]+?\.(?=<\/p>)/g, '')
    .replace(/(<h2[^>]*>)Official ([a-z-]+) local guide routing(<\/h2>)/g, (all, open, field, close) => `${open}Where is the official ${field.replace(/-/g, ' ')} guide?${close}`);
  const list = fieldSources(route);
  if (list && next.includes(PLACEHOLDER)) {
    next = next.replace(PLACEHOLDER, list)
      // The same page claimed a reviewed primary-source set it never listed.
      .replace(/\s*<section class="card dated-fact"><div class="badge">Reviewed source fact<\/div><p>Primary-source set reviewed \d{4}-\d{2}-\d{2}\.<\/p><\/section>/g, '');
  }
  return next;
}

module.exports = { tidyInsight, fieldSources, PLACEHOLDER };
