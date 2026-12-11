'use strict';
// The velocity preflight checks what a reader is served: kept insight pages, their hub
// links at the hubs' final destination, and live pages that are all staged.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const preflight = require('../preflight_velocity_integrity');

// A fake search rescue: the atlas and cluster hubs were folded into /dentistry/ and only
// the kept insight page is served.
const rescue = {
  allowed: (r) => r === '/insights/kept.html',
  target: (r) => ({ '/atlas/dentistry/': '/dentistry/', '/dentistry/second-opinion/': '/dentistry/' })[r],
};
const reg = { dentistry: { atlas_path: '/atlas/dentistry/', clusters: { 'second-opinion': { path: '/dentistry/second-opinion/' } } } };
const body = 'top ' + 'word '.repeat(130) + ' bottom';
const page = (links) => `<main>${links.map((h) => `<a href="${h}">x</a>`).join('')}${body}</main>`;
const item = (p) => ({ publish_path: p, vertical: 'dentistry', cluster: 'second-opinion' });

test('a kept page linking its hubs at their final destination passes', () => {
  const r = preflight.servedPageFindings([item('/insights/kept.html')], reg, () => page(['/dentistry/']), rescue);
  assert.deepStrictEqual(r, { checked: 1, fail: [] });
});

test('a kept page with no hub link fails for both hubs', () => {
  const r = preflight.servedPageFindings([item('/insights/kept.html')], reg, () => page(['/about']), rescue);
  assert.strictEqual(r.fail.length, 2);
});

test('a retired page is not served, so it is not checked', () => {
  let read = 0;
  const r = preflight.servedPageFindings([item('/insights/kept.html'), item('/insights/retired.html')], reg, () => { read++; return page(['/dentistry/']); }, rescue);
  assert.strictEqual(read, 1);
  assert.strictEqual(r.checked, 1);
});

test('checking no served page fails (Rule 0)', () => {
  const r = preflight.servedPageFindings([item('/insights/retired.html')], reg, () => page([]), rescue);
  assert.strictEqual(r.checked, 0);
  assert.ok(r.fail.length > 0);
});

test('a kept page missing on disk fails', () => {
  const r = preflight.servedPageFindings([item('/insights/kept.html')], reg, () => null, rescue);
  assert.ok(r.fail.length > 0);
});

test('staged pages awaiting promotion pass; a promoted page lost from live and a live page not staged fail', () => {
  const live = { pages: [{ slug: '/a/' }] };
  const ok = preflight.stagedLiveFindings(live, { pages: [{ slug: '/a/' }, { slug: '/b/', publication_status: 'STAGED' }] });
  assert.deepStrictEqual(ok, { fail: [], awaiting: ['/b/'] });
  const lost = preflight.stagedLiveFindings(live, { pages: [{ slug: '/a/' }, { slug: '/c/', publication_status: 'ADMITTED' }] });
  assert.strictEqual(lost.fail.length, 1);
  const extra = preflight.stagedLiveFindings({ pages: [{ slug: '/a/' }, { slug: '/d/' }] }, { pages: [{ slug: '/a/' }] });
  assert.strictEqual(extra.fail.length, 1);
  assert.ok(preflight.stagedLiveFindings({ pages: [] }, { pages: [] }).fail.length > 0);
});

test('the real preflight passes on this repo from any working directory', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'preflight_velocity_integrity.js')], { cwd: os.tmpdir(), encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /PREFLIGHT PASS: [1-9]\d* served insight pages checked/);
});
