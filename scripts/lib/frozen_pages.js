'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '../..');
const REGISTRY_REL = 'data/release/frozen_page_registry.json';
const REGISTRY_PATH = path.join(ROOT, REGISTRY_REL);
const CACHE_DIR_REL = 'data/release/frozen_html_cache';
const CACHE_DIR = path.join(ROOT, CACHE_DIR_REL);
const ADMISSION_PATH = path.join(ROOT, 'data/content/page_admission_registry.json');
const ACTIVE_SCOPE_REL = 'data/release/active_mutation_scope.json';
const ACTIVE_SCOPE_PATH = path.join(ROOT, ACTIVE_SCOPE_REL);
const PENDING_SCOPE_REL = 'data/release/pending_mutation_routes.json';
const PENDING_SCOPE_PATH = path.join(ROOT, PENDING_SCOPE_REL);

function stableNow() {
  const d = process.env.SOURCE_DATE || new Date().toISOString().slice(0, 10);
  return `${d}T00:00:00.000Z`;
}
function sha256(buffer) { return crypto.createHash('sha256').update(buffer).digest('hex'); }
function readJson(abs, fallback) { try { return JSON.parse(fs.readFileSync(abs, 'utf8')); } catch { return fallback; } }
function writeJsonAtomic(abs, value) {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  JSON.parse(fs.readFileSync(tmp, 'utf8'));
  fs.renameSync(tmp, abs);
}
function normalizeRoute(route) {
  let out = String(route || '').trim();
  if (!out) return '';
  try { if (/^https?:\/\//i.test(out)) out = new URL(out).pathname; } catch {}
  out = out.split('?')[0].split('#')[0];
  if (!out.startsWith('/')) out = `/${out}`;
  out = out.replace(/\/{2,}/g, '/');
  // Canonical static routes use directory form for index documents. Agent reports
  // commonly name the rendered implementation path (`/foo/index.html`); normalize
  // that to the same `/foo/` identity used by admission and frozen-page registries.
  if (out.endsWith('/index.html')) out = out.slice(0, -'index.html'.length);
  if (!out.endsWith('/') && !out.endsWith('.html')) out += '/';
  return out;
}
function implementationPathToRoute(value) {
  let p = String(value || '').trim().replace(/^https?:\/\/[^/]+\//, '').replace(/^\/+/, '').split('?')[0].split('#')[0];
  if (!p) return '';
  if (p.endsWith('/index.html')) return normalizeRoute(`/${p.slice(0, -'index.html'.length)}`);
  if (p.endsWith('.html')) return normalizeRoute(`/${p}`);
  return normalizeRoute(`/${p}`);
}
function routeToRenderedRel(route) {
  const r = normalizeRoute(route);
  if (r === '/') return 'index.html';
  if (r.endsWith('.html')) return r.slice(1);
  return `${r.slice(1).replace(/\/$/, '')}/index.html`;
}
function cacheRelForHash(hash) { return `${CACHE_DIR_REL}/${hash.slice(0, 2)}/${hash}.html.gz`; }
function loadRegistry() { return readJson(REGISTRY_PATH, { schema_version: '2.0', authority: 'docs/PAGE_RELEASE_LAW.md', generated_at: stableNow(), count: 0, pages: [] }); }
// The registry is committed, and the build saves it. A save that changes nothing but
// the date made every build on a new day a source mutation (canonical-domains HARD_FAIL
// in Search Outcomes Weekly, 26-29 Nov 2026, which runs before that day's Search Loop
// commit). So updated_at moves only when the content of the registry moves.
function registryBody(registry) { const { updated_at, ...rest } = registry; return JSON.stringify(rest); }
function saveRegistry(registry) {
  registry.schema_version = '2.0';
  registry.authority = 'docs/PAGE_RELEASE_LAW.md';
  registry.count = (registry.pages || []).length;
  registry.pages = (registry.pages || []).slice().sort((a, b) => a.route.localeCompare(b.route));
  const onDisk = readJson(REGISTRY_PATH, null);
  const unchanged = onDisk && onDisk.updated_at && registryBody(onDisk) === registryBody(registry);
  registry.updated_at = unchanged ? onDisk.updated_at : stableNow();
  writeJsonAtomic(REGISTRY_PATH, registry);
}
function admissionPages() { return readJson(ADMISSION_PATH, { pages: [] }).pages || []; }
function admissionByRoute() { return new Map(admissionPages().map((p) => [normalizeRoute(p.path), p])); }
function writeCache(buffer) {
  const htmlHash = sha256(buffer);
  const rel = cacheRelForHash(htmlHash);
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const gz = zlib.gzipSync(buffer, { level: 9, mtime: 0 });
    fs.writeFileSync(abs, gz);
  }
  return { htmlHash, rel, cacheHash: sha256(fs.readFileSync(abs)) };
}
/**
 * The dates a rendered page DECLARES about itself: the visible "Last reviewed"
 * stamp and the JSON-LD dateModified. These are what a crawler or an answer
 * engine reads on the page, so the sitemap may never claim an older date than
 * either of them. Returned sorted ascending, YYYY-MM-DD, deduplicated.
 */
function declaredDatesInHtml(html) {
  const text = String(html || '');
  const out = new Set();
  for (const m of text.matchAll(/data-review-date="true"[^<]*<time datetime="(\d{4}-\d{2}-\d{2})/g)) out.add(m[1]);
  for (const m of text.matchAll(/"dateModified"\s*:\s*"(\d{4}-\d{2}-\d{2})/g)) out.add(m[1]);
  return [...out].sort();
}
/**
 * The sitemap lastmod a frozen route carries, and the ONLY place it is decided.
 *
 * accepted_lastmod is what build_site.js publishes as <lastmod> for every FROZEN
 * route, overriding the build's own content-hash date. Until 2026-09-21 it was
 * `page.lastmod || previous.accepted_lastmod`, and page.lastmod comes from the
 * admission registry, which is rebuilt from published_urls.json, which is
 * written from the sitemap entries this value just overrode. That is a closed
 * loop: a route admitted on 2026-06-19 kept a 2026-06-19 lastmod through every
 * refreeze, including the 2026-08-26 answer-shape pass that rewrote its direct
 * answer and stamped "Last reviewed: 2026-08-26" on the page itself. 1,918 of
 * 2,118 frozen routes ended up advertising a sitemap date older than the date
 * printed on the page, and 91 days after the admission date (2026-09-18) the
 * cadence gate read the whole baseline as stale and turned Validate Repo red on
 * every push. The pages were not stale. The signal was.
 *
 * The rule now: the date never goes backwards, never claims older than the page
 * itself does, and advances to the freeze date whenever the accepted bytes
 * change. Unchanged bytes keep their date, so a no-op refreeze is not a bump.
 */
function acceptedLastmodFor({ pageLastmod = '', previousLastmod = '', previousHash = '', nextHash = '', declaredDates = [], freezeDate = '' }) {
  const day = (v) => String(v || '').slice(0, 10);
  const candidates = [day(pageLastmod), day(previousLastmod), ...(declaredDates || []).map(day)];
  const bytesChanged = !previousHash || previousHash !== nextHash;
  if (bytesChanged) candidates.push(day(freezeDate));
  return candidates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().at(-1) || '';
}
function recordForPage(page, previous = null) {
  const route = normalizeRoute(page.path);
  const renderedRel = routeToRenderedRel(route);
  const renderedAbs = path.join(ROOT, renderedRel);
  if (!fs.existsSync(renderedAbs)) throw new Error(`Cannot freeze missing rendered route ${route} -> ${renderedRel}`);
  const buffer = fs.readFileSync(renderedAbs);
  const cache = writeCache(buffer);
  const sourceFingerprint = sha256(Buffer.from(JSON.stringify({ path: route, source_file: page.source_file, generator: page.generator, admission_basis: page.admission_basis }), 'utf8'));
  // A refreeze that accepts the same bytes from the same source keeps its date (like
  // accepted_lastmod above): no-op refreezes are not bumps, so a rebuild is byte-stable.
  const sameAsBefore = Boolean(previous && previous.refrozen_at && previous.accepted_html_sha256 === cache.htmlHash && previous.cache_sha256 === cache.cacheHash && previous.source_fingerprint === sourceFingerprint);
  return {
    route,
    state: 'FROZEN',
    rendered_file: renderedRel,
    accepted_html_sha256: cache.htmlHash,
    cache_file: cache.rel,
    cache_sha256: cache.cacheHash,
    accepted_lastmod: acceptedLastmodFor({
      pageLastmod: page.lastmod,
      previousLastmod: previous?.accepted_lastmod,
      previousHash: previous?.accepted_html_sha256,
      nextHash: cache.htmlHash,
      declaredDates: declaredDatesInHtml(buffer.toString('utf8')),
      freezeDate: stableNow()
    }),
    admission_basis: page.admission_basis || previous?.admission_basis || '',
    source_owner: page.source_owner || previous?.source_owner || '',
    source_file: page.source_file || previous?.source_file || '',
    generator: page.generator || previous?.generator || '',
    source_fingerprint: sourceFingerprint,
    frozen_at: previous?.frozen_at || stableNow(),
    refrozen_at: previous ? (sameAsBefore ? previous.refrozen_at : stableNow()) : null,
    transaction: null
  };
}
function seedAcceptedPages({ onlyMissing = false } = {}) {
  const registry = loadRegistry();
  const prior = new Map((registry.pages || []).map((p) => [normalizeRoute(p.route), p]));
  const out = [];
  let added = 0, refreshed = 0;
  for (const page of admissionPages()) {
    const route = normalizeRoute(page.path);
    const previous = prior.get(route) || null;
    if (onlyMissing && previous) { out.push(previous); continue; }
    const next = recordForPage(page, previous);
    out.push(next);
    if (previous) refreshed += 1; else added += 1;
  }
  registry.pages = out;
  registry.baseline_source = registry.baseline_source || 'uploaded approved baseline artifact';
  saveRegistry(registry);
  return { count: out.length, added, refreshed };
}
function freezeRoute(route) {
  const r = normalizeRoute(route);
  const admission = admissionByRoute().get(r);
  if (!admission) throw new Error(`Cannot freeze non-admitted route: ${r}`);
  const registry = loadRegistry();
  const idx = (registry.pages || []).findIndex((p) => normalizeRoute(p.route) === r);
  const previous = idx >= 0 ? registry.pages[idx] : null;
  const next = recordForPage(admission, previous);
  if (idx >= 0) registry.pages[idx] = next; else registry.pages.push(next);
  saveRegistry(registry);
  return next;
}
function freezeNewAdmitted() {
  const registry = loadRegistry();
  const known = new Set((registry.pages || []).map((p) => normalizeRoute(p.route)));
  const added = [];
  for (const page of admissionPages()) {
    const route = normalizeRoute(page.path);
    if (known.has(route)) continue;
    const next = recordForPage(page, null);
    registry.pages.push(next); known.add(route); added.push(route);
  }
  saveRegistry(registry);
  return { added_count: added.length, routes: added };
}
function mutableRouteSet() {
  const set = new Set();
  const active = readJson(ACTIVE_SCOPE_PATH, { routes: [] });
  for (const route of active.routes || []) set.add(normalizeRoute(route));
  const raw = process.env.VELOCITY_MUTABLE_ROUTES || '';
  if (raw) {
    let values = [];
    try { values = JSON.parse(raw); } catch { values = raw.split(','); }
    for (const route of values || []) set.add(normalizeRoute(route));
  }
  return set;
}
function restoreFrozenPages() {
  const registry = loadRegistry();
  const mutable = mutableRouteSet();
  let restored = 0, already = 0, skipped = 0;
  for (const record of registry.pages || []) {
    const route = normalizeRoute(record.route);
    if (mutable.has(route) || record.state === 'TRANSACTIONALLY_THAWED' || record.state === 'UNLOCKED_FOR_REBUILD') { skipped += 1; continue; }
    if (record.state !== 'FROZEN') continue;
    const cacheAbs = path.join(ROOT, record.cache_file);
    if (!fs.existsSync(cacheAbs)) throw new Error(`Missing frozen cache blob for ${route}: ${record.cache_file}`);
    const gz = fs.readFileSync(cacheAbs);
    if (sha256(gz) !== record.cache_sha256) throw new Error(`Frozen cache hash mismatch for ${route}`);
    const html = zlib.gunzipSync(gz);
    if (sha256(html) !== record.accepted_html_sha256) throw new Error(`Frozen HTML hash mismatch for ${route}`);
    const renderedAbs = path.join(ROOT, record.rendered_file || routeToRenderedRel(route));
    const current = fs.existsSync(renderedAbs) ? fs.readFileSync(renderedAbs) : null;
    if (current && sha256(current) === record.accepted_html_sha256) { already += 1; continue; }
    fs.mkdirSync(path.dirname(renderedAbs), { recursive: true });
    fs.writeFileSync(renderedAbs, html);
    restored += 1;
  }
  return { restored, already, skipped, frozen_count: (registry.pages || []).filter((p) => p.state === 'FROZEN').length };
}
function verifyFrozenPages({ requireRenderedMatch = true } = {}) {
  const registry = loadRegistry();
  const errors = [];
  for (const record of registry.pages || []) {
    if (record.state !== 'FROZEN') continue;
    const route = normalizeRoute(record.route);
    const cacheAbs = path.join(ROOT, record.cache_file || '');
    if (!fs.existsSync(cacheAbs)) { errors.push(`${route}:cache_missing`); continue; }
    const gz = fs.readFileSync(cacheAbs);
    if (sha256(gz) !== record.cache_sha256) errors.push(`${route}:cache_hash_mismatch`);
    let html;
    try { html = zlib.gunzipSync(gz); } catch { errors.push(`${route}:cache_gzip_invalid`); continue; }
    if (sha256(html) !== record.accepted_html_sha256) errors.push(`${route}:accepted_hash_mismatch`);
    if (requireRenderedMatch) {
      const rendered = path.join(ROOT, record.rendered_file || routeToRenderedRel(route));
      if (!fs.existsSync(rendered)) errors.push(`${route}:rendered_missing`);
      else if (sha256(fs.readFileSync(rendered)) !== record.accepted_html_sha256) errors.push(`${route}:rendered_not_frozen`);
    }
  }
  return { ok: errors.length === 0, errors, count: (registry.pages || []).length };
}
function pruneFrozenCache({ dryRun = false } = {}) {
  // The cache is content-addressed, so every refreeze writes new blobs and the
  // superseded ones stay on disk forever. After one full-portfolio refreeze the
  // cache held 7,764 blobs for 2,325 accepted routes - 5,439 orphans, 28.8 MB.
  //
  // Keeps anything the registry points at, plus the prior bytes of any route
  // currently mid-transaction: rollbackMutationScope restores from those, so
  // deleting them would strip the undo out of an open repair.
  const registry = loadRegistry();
  const keep = new Set();
  for (const page of registry.pages || []) {
    if (page.cache_file) keep.add(path.join(ROOT, page.cache_file));
    const prior = page.transaction && page.transaction.prior_html_sha256;
    if (prior) keep.add(path.join(ROOT, cacheRelForHash(prior)));
  }
  const removed = [];
  let bytes = 0;
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(abs); continue; }
      if (!entry.name.endsWith('.html.gz')) continue;
      if (keep.has(abs)) continue;
      bytes += fs.statSync(abs).size;
      removed.push(path.relative(ROOT, abs));
      if (!dryRun) fs.rmSync(abs, { force: true });
    }
  };
  walk(CACHE_DIR);
  return { dry_run: dryRun, kept: keep.size, removed: removed.length, freed_bytes: bytes };
}

function beginMutationScope(routes, releaseId = `release-${Date.now()}`) {
  const normalized = [...new Set((routes || []).map(normalizeRoute).filter(Boolean))];
  const registry = loadRegistry();
  const byRoute = new Map((registry.pages || []).map((p, i) => [normalizeRoute(p.route), i]));
  const thawed = [];
  for (const route of normalized) {
    const idx = byRoute.get(route);
    if (idx === undefined) continue; // New route: no prior frozen output to thaw.
    const record = registry.pages[idx];
    if (record.state !== 'FROZEN' && record.state !== 'UNLOCKED_FOR_REBUILD') throw new Error(`Route is not safely thawable: ${route}:${record.state}`);
    registry.pages[idx] = { ...record, state: 'TRANSACTIONALLY_THAWED', transaction: { release_id: releaseId, started_at: stableNow(), prior_html_sha256: record.accepted_html_sha256 } };
    thawed.push(route);
  }
  saveRegistry(registry);
  writeJsonAtomic(ACTIVE_SCOPE_PATH, { schema_version: '1.0', release_id: releaseId, created_at: stableNow(), routes: normalized, thawed_routes: thawed });
  return { release_id: releaseId, routes: normalized, thawed_routes: thawed };
}
/**
 * Thaw further routes INTO the scope that is already open.
 *
 * beginMutationScope fixes the mutable set before anything is promoted or built. That
 * is correct for repair specs, which are known up front, and impossible for inbound
 * links, which are not: a release cannot know which host has to carry a link to a new
 * page until the page exists, is rendered, and is in the sitemap - all of which happen
 * after the scope is open.
 *
 * On 2026-09-11 that gap published 7 pages with no inbound link. The orphan-adoption
 * pass runs at stage 19 of release:velocity-intake and promotion happens at stage 20,
 * so a route promoted by a release could never be in the orphan set that release
 * measured, and no host was ever thawed to receive its link. The queue could only ever
 * work one release behind, which is the same as not working.
 *
 * Extending is safe because it is strictly additive and uses the same transaction the
 * scope was opened with: a route thawed here is recorded in thawed_routes, so
 * acceptMutationScope refreezes it under the same marker-preservation check as any
 * other, and rollbackMutationScope restores it with the rest. A route already thawed in
 * this transaction is left alone rather than re-stamped, so its prior_html_sha256 keeps
 * pointing at the bytes the release actually started from.
 */
function extendMutationScope(routes, releaseId = null, source = 'runtime') {
  const scope = readJson(ACTIVE_SCOPE_PATH, null);
  if (!scope) throw new Error('extend_mutation_scope_without_active_scope');
  const inScope = new Set((scope.routes || []).map(normalizeRoute));
  const normalized = [...new Set((routes || []).map(normalizeRoute).filter(Boolean))];
  const registry = loadRegistry();
  const byRoute = new Map((registry.pages || []).map((p, i) => [normalizeRoute(p.route), i]));
  const thawed = [];
  const added = [];
  for (const route of normalized) {
    if (!inScope.has(route)) { inScope.add(route); added.push(route); }
    const idx = byRoute.get(route);
    if (idx === undefined) continue; // New route: no prior frozen output to thaw.
    const record = registry.pages[idx];
    if (record.state === 'TRANSACTIONALLY_THAWED') continue; // Already open in this transaction.
    if (record.state !== 'FROZEN' && record.state !== 'UNLOCKED_FOR_REBUILD') throw new Error(`Route is not safely thawable: ${route}:${record.state}`);
    registry.pages[idx] = { ...record, state: 'TRANSACTIONALLY_THAWED', transaction: { release_id: releaseId || scope.release_id, started_at: stableNow(), prior_html_sha256: record.accepted_html_sha256 } };
    thawed.push(route);
  }
  saveRegistry(registry);
  scope.routes = [...inScope].sort();
  scope.thawed_routes = [...new Set([...(scope.thawed_routes || []), ...thawed])].sort();
  scope.extensions = [...(scope.extensions || []), { source, extended_at: stableNow(), added, thawed }];
  writeJsonAtomic(ACTIVE_SCOPE_PATH, scope);
  return { release_id: scope.release_id, added, thawed_routes: thawed };
}
const ACCEPTANCE_REPORT_REL = 'artifacts/validation/mutation-scope-acceptance.json';

/**
 * The ACCEPTED bytes for a route, read from the frozen HTML cache, or null.
 *
 * acceptMutationScope() below already gunzips this blob to decide whether a rebuild
 * lost something the accepted page was delivering. The generator needs the same
 * bytes for the opposite reason: to know, while it is still choosing what to render,
 * what this page is currently delivering, so it does not have to lose it first and be
 * refused. Exported rather than duplicated so both sides read one definition of
 * "what this route currently ships".
 *
 * `registry` is optional and exists so a caller rendering thousands of pages parses
 * the registry once instead of per page. A missing record, missing hash or missing
 * cache blob yields null, which every caller must treat as "nothing is known to be
 * delivered" - never as "nothing is delivered".
 */
function acceptedHtmlForRoute(route, registry = null) {
  const r = normalizeRoute(route);
  if (!r) return null;
  const reg = registry || loadRegistry();
  const record = (reg.pages || []).find((p) => normalizeRoute(p.route) === r);
  const hash = record && record.accepted_html_sha256;
  if (!hash) return null;
  const abs = path.join(ROOT, record.cache_file || cacheRelForHash(hash));
  try { return zlib.gunzipSync(fs.readFileSync(abs)).toString('utf8'); } catch { return null; }
}

/**
 * Accept a thawed route only if it kept what it was already delivering.
 *
 * beginMutationScope() records transaction.prior_html_sha256 for exactly this
 * comparison and nothing ever read it. A rebuild that comes back missing a marker
 * some landed ledger row depends on is not a repair, it is a trade - and freezing it
 * makes the thinner page the new accepted copy, which is how 2026-09-04 lost nine
 * delivered recommendations from /uscis-medical/ to buy one H2. See
 * scripts/lib/route_marker_preservation.js.
 *
 * A route that lost a marker is REJECTED, not accepted: its prior bytes go back on
 * disk, its registry record returns to FROZEN untouched, and the route is reported.
 * The rejection is per route - the rest of the release still lands, because refusing
 * one bad mutation is not a reason to withhold every good one.
 */
function acceptMutationScope() {
  const scope = readJson(ACTIVE_SCOPE_PATH, null);
  if (!scope) return { accepted: 0, routes: [], rejected: [], examined: 0 };
  const { ledgerMarkersByRoute, lostMarkers } = require('./route_marker_preservation');
  const markersByRoute = ledgerMarkersByRoute({ normalizeRoute, implementationPathToRoute });

  const registry = loadRegistry();
  const byRoute = new Map((registry.pages || []).map((p, i) => [normalizeRoute(p.route), i]));

  const accepted = [];
  const rejected = [];
  const retired = [];
  let examined = 0;
  const admitted = admissionByRoute();

  for (const route of scope.thawed_routes || []) {
    const idx = byRoute.get(route);
    const record = idx === undefined ? null : registry.pages[idx];
    const priorHash = record && record.transaction && record.transaction.prior_html_sha256;
    const renderedRel = (record && record.rendered_file) || routeToRenderedRel(route);
    const renderedAbs = path.join(ROOT, renderedRel);

    // A thawed route that is no longer admitted (search rescue retired it behind a
    // 301) has no page to accept: freezeRoute() refuses it, and that throw ended
    // every Velocity Content Release from 3 Nov 2026 (/uscis-medical/civil-surgeon-near-me/,
    // thawed for an agent repair after the rescue retired it). It goes back exactly
    // as it was frozen - accepted bytes on disk, record FROZEN - and is reported.
    if (!admitted.has(route)) {
      if (priorHash) {
        const priorAbs = path.join(ROOT, cacheRelForHash(priorHash));
        if (fs.existsSync(priorAbs)) { fs.mkdirSync(path.dirname(renderedAbs), { recursive: true }); fs.writeFileSync(renderedAbs, zlib.gunzipSync(fs.readFileSync(priorAbs))); }
      }
      const current = loadRegistry();
      const at = (current.pages || []).findIndex((p) => normalizeRoute(p.route) === route);
      if (at >= 0) { current.pages[at] = { ...current.pages[at], state: 'FROZEN', transaction: null }; saveRegistry(current); }
      retired.push({ route, rendered_file: renderedRel, reason: 'not_admitted_retired' });
      continue;
    }
    const rows = markersByRoute.get(route) || [];

    let lost = [];
    let priorHtml = null;
    if (priorHash && rows.length && fs.existsSync(renderedAbs)) {
      const priorAbs = path.join(ROOT, cacheRelForHash(priorHash));
      if (fs.existsSync(priorAbs)) {
        priorHtml = zlib.gunzipSync(fs.readFileSync(priorAbs));
        examined += 1;
        lost = lostMarkers(priorHtml.toString('utf8'), fs.readFileSync(renderedAbs, 'utf8'), rows);
      }
    }

    if (!lost.length) { freezeRoute(route); accepted.push(route); continue; }

    // Put the accepted bytes back and leave the record exactly as it was frozen.
    fs.mkdirSync(path.dirname(renderedAbs), { recursive: true });
    fs.writeFileSync(renderedAbs, priorHtml);
    const current = loadRegistry();
    const at = (current.pages || []).findIndex((p) => normalizeRoute(p.route) === route);
    if (at >= 0) { current.pages[at] = { ...current.pages[at], state: 'FROZEN', transaction: null }; saveRegistry(current); }
    rejected.push({
      route,
      rendered_file: renderedRel,
      reason: 'ledgered_markers_lost',
      lost_marker_count: lost.length,
      depended_on_by_rows: lost.reduce((n, entry) => n + entry.depended_on_by.length, 0),
      lost_markers: lost.slice(0, 10)
    });
  }

  fs.rmSync(ACTIVE_SCOPE_PATH, { force: true });

  const report = {
    schema_version: '1.0',
    guard: 'mutation-scope-acceptance',
    release_id: scope.release_id || '',
    checked_at: stableNow(),
    thawed_route_count: (scope.thawed_routes || []).length,
    routes_examined_against_prior: examined,
    accepted_count: accepted.length,
    accepted_routes: accepted,
    rejected_count: rejected.length,
    rejected,
    retired_count: retired.length,
    retired
  };
  writeJsonAtomic(path.join(ROOT, ACCEPTANCE_REPORT_REL), report);

  if (retired.length) console.log(`MUTATION SCOPE: ${retired.length} thawed route(s) are no longer admitted (retired); restored as frozen, not accepted: ${retired.map((r) => r.route).join(', ')}`);
  return { accepted: accepted.length, routes: accepted, rejected, retired, examined, report_rel: ACCEPTANCE_REPORT_REL };
}
function rollbackMutationScope() {
  const scope = readJson(ACTIVE_SCOPE_PATH, null);
  if (!scope) return { rolled_back: 0, routes: [] };
  const registry = loadRegistry();
  for (const record of registry.pages || []) {
    if ((scope.thawed_routes || []).includes(normalizeRoute(record.route))) {
      record.state = 'FROZEN'; record.transaction = null;
    }
  }
  saveRegistry(registry);
  // Clear the active scope before restoration. Otherwise mutableRouteSet() still
  // sees the just-rolled-back routes and incorrectly skips restoring their accepted bytes.
  fs.rmSync(ACTIVE_SCOPE_PATH, { force: true });
  const restored = restoreFrozenPages();
  return { rolled_back: (scope.thawed_routes || []).length, routes: scope.thawed_routes || [], restored };
}
function queueMutationRoutes(routes, source = 'runtime') {
  const current = readJson(PENDING_SCOPE_PATH, { schema_version: '1.0', routes: [], sources: [] });
  const merged = [...new Set([...(current.routes || []), ...(routes || []).map(normalizeRoute)].filter(Boolean))].sort();
  current.routes = merged;
  current.sources = [...(current.sources || []), { source, queued_at: stableNow(), routes: (routes || []).map(normalizeRoute).filter(Boolean) }];
  current.updated_at = stableNow();
  writeJsonAtomic(PENDING_SCOPE_PATH, current);
  return current;
}
function consumePendingMutationRoutes() {
  const current = readJson(PENDING_SCOPE_PATH, { routes: [] });
  fs.rmSync(PENDING_SCOPE_PATH, { force: true });
  return current.routes || [];
}
function frozenMetadataMap() { return new Map((loadRegistry().pages || []).map((p) => [normalizeRoute(p.route), p])); }
function applyFrozenMetadataToEntries(entries) {
  const map = frozenMetadataMap();
  for (const entry of entries || []) {
    const record = map.get(normalizeRoute(entry.slug || entry.path));
    if (record?.state === 'FROZEN' && record.accepted_lastmod) entry.lastmod = record.accepted_lastmod;
  }
  return entries;
}
function ensureFrozenInventoryEntries(entries, siteBase) {
  const seen = new Set((entries || []).map((e) => normalizeRoute(e.slug || e.path)));
  const admission = admissionByRoute();
  for (const record of loadRegistry().pages || []) {
    const route = normalizeRoute(record.route);
    if (record.state !== 'FROZEN' || seen.has(route)) continue;
    const page = admission.get(route) || {};
    entries.push({
      slug: route,
      url: new URL(route, siteBase).toString(),
      title: page.primary_query || page.page_type || route,
      description: 'Accepted frozen Listings editorial route.',
      lastmod: record.accepted_lastmod || page.lastmod || '',
      surface: 'frozen-accepted',
      canonical_domain: page.canonical_domain || 'theindustryguides.com'
    });
    seen.add(route);
  }
  return entries;
}

module.exports = {
  declaredDatesInHtml, acceptedLastmodFor,
  ROOT, REGISTRY_REL, ACTIVE_SCOPE_REL, PENDING_SCOPE_REL,
  normalizeRoute, implementationPathToRoute, routeToRenderedRel,
  loadRegistry, saveRegistry, seedAcceptedPages, freezeRoute, freezeNewAdmitted,
  restoreFrozenPages, verifyFrozenPages, pruneFrozenCache, beginMutationScope, extendMutationScope, acceptMutationScope,
  rollbackMutationScope, queueMutationRoutes, consumePendingMutationRoutes, mutableRouteSet,
  applyFrozenMetadataToEntries, ensureFrozenInventoryEntries, ACCEPTANCE_REPORT_REL,
  acceptedHtmlForRoute
};
