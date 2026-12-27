#!/usr/bin/env node
'use strict';
// An insight never prints a placeholder where its sources belong, or claims a review it cannot show.
const assert = require('assert');
const { tidyInsight, fieldSources, PLACEHOLDER } = require('../lib/insight_sources');

const page = '<h2 class="h2">Official personal-injury local guide routing</h2>'
  + '<section class="card dated-fact"><div class="badge">Reviewed source fact</div><p>Primary-source set reviewed 2026-06-19.</p></section>'
  + '<p class="muted">This page is one literal question in a structured coverage system.</p>'
  + '<p>Kept answer. This page uses the atom above as the decision-support unit and routes local action to theaccidentguides.com.</p>'
  + PLACEHOLDER;
const route = '/insights/personal-injury-example.html';
const out = tidyInsight(page, route);
for (const gone of ['evidence registry', 'Reviewed source fact', 'literal question', 'decision-support unit', 'local guide routing']) {
  assert.ok(!out.includes(gone), `still says: ${gone}`);
}
assert.ok(out.includes('<p>Kept answer.</p>'));
assert.ok(out.includes('Where is the official personal injury guide?'));
assert.ok(out.includes('href="https://www.law.cornell.edu/wex/comparative_negligence"'));
assert.ok(!out.includes('undefined'));
assert.strictEqual(tidyInsight(out, route), out, 'idempotent');

// Every field resolves to registry records.
for (const field of ['personal-injury', 'dentistry', 'trt', 'neuro', 'uscis']) {
  const list = fieldSources(`/insights/${field}-x.html`);
  assert.ok(list.includes('<li>') && !list.includes('undefined'), field);
}

// A page with real sources keeps its dated fact; other routes are untouched.
const sourced = '<section class="card dated-fact"><div class="badge">Reviewed source fact</div><p>Primary-source set reviewed 2026-06-19.</p></section><ul><li>Real</li></ul>';
assert.strictEqual(tidyInsight(sourced, route), sourced);
assert.strictEqual(tidyInsight(page, '/neuro/'), page);
// The senior living hub lists its official sources once.
const hub = tidyInsight('<main><p>Verify figures against the cited sources</p></main>', '/senior-living/');
assert.ok(hub.includes('https://www.tn.gov/tenncare/long-term-services-supports/choices.html') && !hub.includes('undefined'));
assert.strictEqual(tidyInsight(hub, '/senior-living/'), hub, 'idempotent');
// An empty answer and empty lists leave no heading behind.
const empty = '<h2>What is this answer based on?</h2>\n    <p>This page uses the atom above as the decision-support unit and routes local action to dentistryguides.com.</p>\n    <h2>What should I check?</h2>\n    \n    <h2>Which warning signs should I watch for?</h2>\n    \n    <h2>Where is the full guide for this topic?</h2>';
assert.strictEqual(tidyInsight(empty, route).trim(), '<h2>Where is the full guide for this topic?</h2>');
console.log('PASS insight sources');
