#!/usr/bin/env node
'use strict';
// Velocity integrity: every served insight page links its cluster hub and its atlas hub,
// the atlas counts match the registries, and the live page list matches the staged list.
// Runs in the core and release validation profiles (_validation_registry.json), so CI
// runs it on every build.
const fs = require('fs');
const { stripTags } = require('./lib/html_text');
const { softMin } = require('./lib/soft_limit');
const searchRescue = require('./lib/search_rescue');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function hasLink(html, href){
  return html.includes(`href="${href}"`) || html.includes(`href='${href}'`);
}
function words(html){
  return stripTags(html, ' ').split(/\s+/).filter(Boolean).length;
}

// The 2 Nov 2026 search rescue (#263) kept a reviewed set of pages, 301'd every other
// insight page and hub to where it now lives, and rewrote the kept pages' links to that
// final destination (search_rescue.resolveLinks). So only a kept page is served and
// checked, and a hub link is expected at the hub's final destination.
function isServed(route, rescue = searchRescue){
  return rescue.allowed(route) || rescue.allowed(route.replace(/\.html$/, ''));
}
function hubHref(route, rescue = searchRescue){
  return rescue.target(route) || route;
}

function pageFindings(item, html, reg, rescue = searchRescue){
  const f = item.publish_path.replace('/','');
  const out = [];
  const cpath = reg[item.vertical]?.clusters?.[item.cluster]?.path;
  const apath = reg[item.vertical]?.atlas_path;
  if (cpath && !hasLink(html, hubHref(cpath, rescue))) out.push(`missing cluster link ${f}`);
  if (apath && !hasLink(html, hubHref(apath, rescue))) out.push(`missing atlas link ${f}`);
  if (!/top/.test(html)) out.push(`missing top marker ${f}`);
  if (!/bottom/.test(html)) out.push(`missing bottom marker ${f}`);
  // Word count of our own page: under 120 only warns (no-petty-tests); a page with no words fails.
  if (softMin(words(html), 120, `${f} words`) === 'missing') out.push(`no words ${f}`);
  return out;
}

// readHtml(relPath) returns the page or null when it is not on disk.
function servedPageFindings(map, reg, readHtml, rescue = searchRescue){
  const fail = [];
  let checked = 0;
  for (const item of map) {
    if (!item.publish_path || !isServed(item.publish_path, rescue)) continue;
    const html = readHtml(item.publish_path.replace('/',''));
    if (html === null) { fail.push(`missing page ${item.publish_path.replace('/','')}`); continue; }
    checked++;
    fail.push(...pageFindings(item, html, reg, rescue));
  }
  // Rule 0: a run that looked at no served page proved nothing.
  if (!checked) fail.push('checked no served insight page (search rescue kept list or query map empty)');
  return { checked, fail };
}

// Staged is the release queue, so it may hold pages not yet promoted (publication_status
// STAGED, see scripts/release/promote_staged_content.js). A live page that is not staged,
// or a staged page marked promoted that is not live, is a real loss.
function stagedLiveFindings(live, staged){
  const fail = [];
  const awaiting = [];
  const l = new Set(live.pages.map(p=>p.slug));
  const s = new Set(staged.pages.map(p=>p.slug));
  if (!l.size) fail.push('live page list is empty');
  for (const x of l) if (!s.has(x)) fail.push(`extra live ${x}`);
  for (const p of staged.pages) {
    if (l.has(p.slug)) continue;
    if (p.publication_status === 'STAGED') awaiting.push(p.slug);
    else fail.push(`missing live ${p.slug}`);
  }
  return { fail, awaiting };
}

function main(){
  const fail = [];
  const readJson = (p) => {
    const fp = path.join(ROOT,p);
    if (!fs.existsSync(fp)) { fail.push(`missing ${p}`); return null; }
    try { return JSON.parse(fs.readFileSync(fp,'utf8')); }
    catch(e){ fail.push(`bad JSON ${p}`); return null; }
  };
  const readHtml = (rel) => {
    const fp = path.join(ROOT, rel);
    return fs.existsSync(fp) ? fs.readFileSync(fp, 'utf8') : null;
  };

  const reg = readJson('content/_shared/query_cluster_registry.json');
  const atlas = readJson('content/_shared/atlas_registry.json');
  const map = readJson('content/_shared/query_to_cluster_map.json');
  const live = readJson('content/_live/pages.json');
  const staged = readJson('content/_staged/pages.json');

  let checked = 0;
  let awaiting = [];
  if (reg && atlas && map) {
    for (const [v,m] of Object.entries(reg)) {
      const clusters = Object.keys(m.clusters||{}).length;
      const queries = map.filter(x=>x.vertical===v).length;
      if (atlas[v]?.total_clusters !== clusters) fail.push(`${v} cluster mismatch`);
      if (atlas[v]?.total_queries !== queries) fail.push(`${v} query mismatch`);
    }
    const pages = servedPageFindings(map, reg, readHtml);
    checked = pages.checked;
    fail.push(...pages.fail);
  }

  if (live && staged) {
    const sl = stagedLiveFindings(live, staged);
    awaiting = sl.awaiting;
    fail.push(...sl.fail);
  }

  if (fail.length){
    console.error("PREFLIGHT FAIL");
    fail.forEach(x=>console.error(x));
    process.exit(1);
  }

  console.log(`PREFLIGHT PASS: ${checked} served insight pages checked; ${live.pages.length} live pages, all staged; ${awaiting.length} staged awaiting promotion`);
  awaiting.forEach(x=>console.log(`  staged, not yet promoted: ${x}`));
}

if (require.main === module) main();

module.exports = { hubHref, isServed, pageFindings, servedPageFindings, stagedLiveFindings };
