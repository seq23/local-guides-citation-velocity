#!/usr/bin/env node
'use strict';
// A rebuild on a new day must not rewrite the committed frozen-page registry when no
// page changed. Until 30 Nov 2026 every save stamped refrozen_at and updated_at with
// today's date, so any build run before that day's Search Loop commit mutated
// data/release/frozen_page_registry.json and canonical-domains (HARD_FAIL) refused it:
// Search Outcomes Weekly was red 26-29 Nov. A real change still moves the dates.
// Run from test_mutation_scope_retired.js in CI. The test restores every file it touches.
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const ROOT = path.resolve(__dirname, '../..');
const REG = 'data/release/frozen_page_registry.json';
const touched = [REG];
const saved = new Map(touched.map((rel) => [rel, fs.readFileSync(path.join(ROOT, rel))]));
const fp = require('../lib/frozen_pages.js');
const admitted = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, 'data/content/page_admission_registry.json'), 'utf8')).pages.map((p) => p.path));
const route = (fp.loadRegistry().pages.find((p) => p.state === 'FROZEN' && admitted.has(p.route) && p.refrozen_at) || {}).route;
const prevDate = process.env.SOURCE_DATE;
try {
  assert.ok(route, 'needs one frozen, admitted, refrozen route');
  // Bring the registry in line with today's build output first (a real accept), then
  // a second save on a later day with nothing changed must leave it byte-identical.
  process.env.SOURCE_DATE = '2099-01-01';
  fp.freezeRoute(route);
  const settled = fs.readFileSync(path.join(ROOT, REG));
  process.env.SOURCE_DATE = '2099-01-02';
  fp.freezeRoute(route);
  assert.ok(settled.equals(fs.readFileSync(path.join(ROOT, REG))), 'a no-op refreeze on a new day rewrote the registry');
  // A real change (different accepted bytes) still moves refrozen_at and updated_at.
  const reg = JSON.parse(settled.toString('utf8'));
  reg.pages.find((p) => p.route === route).accepted_html_sha256 = 'stale';
  fs.writeFileSync(path.join(ROOT, REG), JSON.stringify(reg, null, 2) + '\n');
  process.env.SOURCE_DATE = '2099-01-03';
  const next = fp.freezeRoute(route);
  assert.equal(next.refrozen_at, '2099-01-03T00:00:00.000Z', 'a changed page must be re-stamped');
  assert.equal(fp.loadRegistry().updated_at, '2099-01-03T00:00:00.000Z', 'a changed registry must move updated_at');
  console.log(`FROZEN REGISTRY DATE STABLE PASS: no-op refreeze of ${route} left the registry byte-identical; a real change re-stamped it`);
} finally {
  if (prevDate === undefined) delete process.env.SOURCE_DATE; else process.env.SOURCE_DATE = prevDate;
  for (const [rel, buf] of saved) fs.writeFileSync(path.join(ROOT, rel), buf);
}
