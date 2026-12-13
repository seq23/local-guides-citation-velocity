#!/usr/bin/env node
'use strict';
/**
 * served-cache-headers: every served HTML route and /assets/* get exactly one
 * edge-cacheable Cache-Control rule from _headers.
 *
 * Cloudflare Pages joins the values of every _headers rule a URL matches, and
 * any URL matching no rule goes out as max-age=0, must-revalidate (uncacheable
 * at the zone). PR #343 shipped /terms without a _headers rule after the edge
 * cache half was cut from validate_network_crawler_contract.js on 10 Nov 2026
 * (a85ab317c8). This restores only the public-fact half:
 *   1. Every served HTML route (except 404.html) matches exactly one
 *      Cache-Control rule carrying s-maxage>0 and neither no-store nor private.
 *   2. /assets/* matches exactly one Cache-Control rule.
 *   3. Zero served pages examined is itself a failure.
 *
 * The zone-config-shape half stays cut (10 Nov 2026 bar).
 */
const fs = require('fs');
const path = require('path');
const servedTree = require('../lib/served_tree');

const ROOT = path.resolve(__dirname, '..', '..');

function parseHeaders(headersText) {
  const rules = [];
  let cur = null;
  for (const rawLine of String(headersText || '').split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (!/^\s/.test(rawLine)) {
      cur = { pattern: trimmed, headers: [] };
      rules.push(cur);
      continue;
    }
    const m = trimmed.match(/^([A-Za-z-]+):\s*(.*)$/);
    if (cur && m) cur.headers.push([m[1].toLowerCase(), m[2]]);
  }
  return rules;
}

function patternToRegExp(pattern) {
  return new RegExp(
    '^' +
      pattern
        .split(/(\*|:[A-Za-z]\w*)/)
        .map((part) => {
          if (part === '*') return '.*';
          if (part.startsWith(':')) return '[^/]+';
          return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        })
        .join('') +
      '$'
  );
}

function checkServedCacheHeaders({ headersText, servedUrls }) {
  const rules = parseHeaders(headersText);
  const compiled = rules.map((r) => ({ ...r, re: patternToRegExp(r.pattern) }));
  const cacheControlFor = (url) =>
    compiled
      .filter((r) => r.re.test(url))
      .flatMap((r) =>
        r.headers
          .filter(([k]) => k === 'cache-control')
          .map(([, v]) => `${r.pattern} => ${v}`)
      );

  const errors = [];
  const uncached = [];
  const doubled = [];
  let checked = 0;

  for (const url of servedUrls) {
    checked += 1;
    const cc = cacheControlFor(url);
    if (cc.length > 1) {
      doubled.push(`${url} (${cc.join(' | ')})`);
    } else if (
      !cc.length ||
      !/s-maxage=[1-9]/.test(cc[0]) ||
      /\b(no-store|private)\b/i.test(cc[0])
    ) {
      uncached.push(`${url}${cc.length ? ` (${cc[0]})` : ' (no Cache-Control rule)'}`);
    }
  }

  if (!checked) errors.push('edge_cache: zero served pages examined');
  for (const u of uncached.slice(0, 20)) errors.push(`edge_cache_not_cacheable:${u}`);
  if (uncached.length > 20) errors.push(`edge_cache_not_cacheable: ... ${uncached.length - 20} more`);
  for (const u of doubled.slice(0, 20)) errors.push(`edge_cache_cache_control_joined:${u}`);
  if (doubled.length > 20) errors.push(`edge_cache_cache_control_joined: ... ${doubled.length - 20} more`);

  const assetsCc = cacheControlFor('/assets/site.css');
  if (assetsCc.length !== 1) {
    errors.push(`edge_cache: /assets/* must get exactly one Cache-Control (got ${assetsCc.length})`);
  }

  return {
    ok: errors.length === 0,
    served_pages_checked: checked,
    assets_cache_control_rules: assetsCc.length,
    uncached,
    doubled,
    errors
  };
}

function servedUrlsFromRoot(root = ROOT) {
  const urls = [];
  for (const abs of servedTree.servedHtmlFiles(root)) {
    const rel = path.relative(root, abs).replace(/\\/g, '/');
    if (rel === '404.html') continue;
    const route = servedTree.routeForHtmlRel(rel);
    if (!route) continue;
    urls.push(route.endsWith('.html') ? route.slice(0, -5) : route);
  }
  return urls;
}

function main() {
  const headersPath = path.join(ROOT, '_headers');
  if (!fs.existsSync(headersPath)) {
    console.error('edge_cache: _headers is missing');
    process.exit(1);
  }
  const headersText = fs.readFileSync(headersPath, 'utf8');
  const servedUrls = servedUrlsFromRoot(ROOT);
  const result = checkServedCacheHeaders({ headersText, servedUrls });
  const report = { validator: 'served-cache-headers', ...result };
  fs.mkdirSync(path.join(ROOT, 'artifacts', 'validation'), { recursive: true });
  fs.writeFileSync(
    path.join(ROOT, 'artifacts', 'validation', 'served-cache-headers.json'),
    JSON.stringify(report, null, 2) + '\n'
  );
  if (!result.ok) {
    console.error(result.errors.slice(0, 60).join('\n'));
    process.exit(1);
  }
  console.log(
    `served-cache-headers passed: ${result.served_pages_checked} served HTML route(s) each get one edge-cacheable Cache-Control; /assets/* gets ${result.assets_cache_control_rules}.`
  );
}

if (require.main === module) main();

module.exports = { parseHeaders, patternToRegExp, checkServedCacheHeaders, servedUrlsFromRoot };
