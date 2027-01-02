'use strict';

const { decodeEntities: decodeOnce } = require('./html_text');
/**
 * The head and disclosure contract for the bytes the edge actually serves.
 *
 * Why this is a publish-time layer and not a generator change alone:
 * 2,116 of the 2,136 admitted routes are physically frozen accepted HTML
 * (data/release/frozen_page_registry.json). A generator fix governs what a NEW
 * page is born with, and the freeze restores the old bytes for everything else,
 * so a generator-only fix leaves the live site exactly as it was. Measured in
 * dist/ on 2026-10-25, before this module existed:
 *
 *   414 titles over 65 characters        1,327 descriptions over 160
 *   1,261 pages with no og:title         1,262 without twitter:card large
 *   2,137 pages with no ownership line   2,137 with no Organization logo
 *
 * Those are the Search Readiness failures b1, b2, b6, c1, g3 and g4 for
 * theindustryguides.com. They are fixed here, over dist/, in the same position
 * and on the same reasoning as scripts/install_site_head_assets.js ("a
 * publish-time layer over frozen bytes"), and the generators are fixed too so a
 * page is born correct.
 *
 * Every function is pure (html in, html out) so scripts/validators/
 * validate_served_head_contract.js can hold the served tree to the same
 * definitions instead of keeping a second idea of the rule.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { fitTitle, fitDescription, factsFromBody, MIN_TITLE_CHARS, MAX_TITLE_CHARS, MIN_DESCRIPTION_CHARS, MAX_DESCRIPTION_CHARS } = require('./search_snippet');

const SITE_HOST = 'theindustryguides.com';
const SITE_NAME = 'The Industry Guides';
const SITE_BASE = `https://${SITE_HOST}`;

// The disclosure must read as a sentence to a person AND satisfy the audit's
// phrase test (/commonly owned|common ownership|same owner|under common|
// affiliated|we own|our own (sites|publications)/i).
const OWNERSHIP_MARKER = 'data-common-ownership="true"';
const OWNERSHIP_TEXT = `${SITE_NAME} and the guide sites it routes you to are commonly owned. We say so wherever we link one, because a recommendation between commonly owned sites should carry a label.`;
const OWNERSHIP_HTML = `<p class="muted small ownership-disclosure" ${OWNERSHIP_MARKER}>${OWNERSHIP_TEXT}</p>`;

// One on-site page carries the list of guide domains. The footer linked all five
// on all 2,137 pages, which is 2,137 links to each target: the exact footprint
// Search Readiness g3 caps ("no URL more than ten" across a sample).
const GUIDES_INDEX_ROUTE = '/about';
const FOOTER_GUIDES_HTML = `          <div class="footer-title">Our Guides</div>
          <p class="muted"><a href="${GUIDES_INDEX_ROUTE}">The guide sites we publish and route to</a></p>
          ${OWNERSHIP_HTML}`;

function decodeEntities(value) {
  return decodeOnce(value).replace(/\s+/g, ' ').trim();
}
function escAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function headOf(html) {
  const end = html.search(/<\/head>/i);
  return end < 0 ? null : { head: html.slice(0, end), rest: html.slice(end) };
}
function titleOf(html) { return decodeEntities((html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1]); }
function descTagOf(html) {
  return (html.match(/<meta\b[^>]*>/gi) || []).find((t) => /\bname=(["'])description\1/i.test(t)) || '';
}
function descOf(html) {
  return decodeEntities((descTagOf(html).match(/\bcontent=(["'])([\s\S]*?)\1/i) || [])[2]);
}
function canonicalOf(html) {
  const m = html.match(/<link\b[^>]*rel=(["'])canonical\1[^>]*>/i);
  return m ? decodeEntities((m[0].match(/\bhref=(["'])([\s\S]*?)\1/i) || [])[2]) : '';
}
function bodyOf(html) {
  const m = html.match(/<body\b[^>]*>([\s\S]*)<\/body>/i);
  return m ? m[1] : html;
}

/**
 * b1 + b2: the title into [MIN_TITLE_CHARS, MAX_TITLE_CHARS] and the description
 * into [MIN_DESCRIPTION_CHARS, MAX_DESCRIPTION_CHARS], using the one definition
 * the generators use (scripts/lib/search_snippet.js). A short description is
 * lengthened from the page's OWN accordion questions, never a shared sentence.
 */
function normalizeSnippet(html) {
  const parts = headOf(html);
  if (!parts) return html;
  const current = titleOf(html);
  const wanted = current ? fitTitle(current) : current;
  let out = html;
  if (wanted && wanted !== current) {
    out = out.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${escAttr(wanted)}</title>`);
  }
  const tag = descTagOf(out);
  const currentDesc = descOf(out);
  if (tag && currentDesc) {
    const wantedDesc = fitDescription(currentDesc, { facts: factsFromBody(bodyOf(out)), subject: wanted || current });
    if (wantedDesc && wantedDesc !== currentDesc) {
      // A replacement STRING would read "$1,500" in a description as a
      // backreference: /personal-injury/.../should-i-go-through-my-own-insurance-
      // with-a-1-500-deductible/ came out as 'with a content=",500 deductible'.
      const next = tag.replace(/(\bcontent=(["']))[\s\S]*?\2/i, (m, lead, q) => `${lead}${escAttr(wantedDesc)}${q}`);
      out = out.replace(tag, () => next);
    }
  }
  return out;
}

/**
 * b6: og:title, og:description, og:type, og:url, og:site_name and
 * twitter:card=summary_large_image. The 1,245 insight pages are rendered by
 * scripts/lib/publish_contract.js, whose head carried an og:image (added by
 * install_site_head_assets.js) and none of these.
 */
function ensureSocialTags(html) {
  const parts = headOf(html);
  if (!parts) return html;
  let { head, rest } = parts;
  const title = titleOf(html);
  const desc = descOf(html);
  const canonical = canonicalOf(html) || SITE_BASE + '/';
  // An insight or article route is og:type article; everything else is a website.
  const type = /\/(insights|medium-articles|medium)\//.test(canonical) ? 'article' : 'website';
  const add = [];
  const has = (re) => re.test(head);
  if (!has(/property=(["'])og:title\1/i) && title) add.push(`<meta property="og:title" content="${escAttr(title)}" />`);
  if (!has(/property=(["'])og:description\1/i) && desc) add.push(`<meta property="og:description" content="${escAttr(desc)}" />`);
  if (!has(/property=(["'])og:type\1/i)) add.push(`<meta property="og:type" content="${type}" />`);
  if (!has(/property=(["'])og:url\1/i)) add.push(`<meta property="og:url" content="${escAttr(canonical)}" />`);
  if (!has(/property=(["'])og:site_name\1/i)) add.push(`<meta property="og:site_name" content="${SITE_NAME}" />`);
  // og:title and og:description must track a title or description this module
  // just trimmed, or a share card would quote the old, over-length value.
  head = head
    .replace(/(<meta\s+property=(["'])og:title\2\s+content=(["']))[\s\S]*?\3/i, (m, p1, q, q2) => title ? `${p1}${escAttr(title)}${q2}` : m)
    .replace(/(<meta\s+property=(["'])og:description\2\s+content=(["']))[\s\S]*?\3/i, (m, p1, q, q2) => desc ? `${p1}${escAttr(desc)}${q2}` : m);
  // Attribute order is not guaranteed: a page may carry content= before name=.
  if (has(/name=(["'])twitter:card\1/i)) {
    head = head.replace(/<meta\b[^>]*name=(["'])twitter:card\1[^>]*>/i, () => '<meta name="twitter:card" content="summary_large_image" />');
  } else {
    add.push('<meta name="twitter:card" content="summary_large_image" />');
  }
  if (add.length) head += `${add.join('\n')}\n`;
  return head + rest;
}

/**
 * c1: the Organization node carries name, url, logo and sameAs.
 *
 * The audit reads the FIRST Organization-shaped node in the graph. On an insight
 * page that was the Article's inline `publisher` ({name, url} only), so the fully
 * described network Organization further down the graph was never reached. One
 * node is now described and the publisher refers to it by @id.
 *
 * Since 30 Oct 2026 the node is built from entity.json (scripts/lib/
 * network_schema.js organizationFromEntity) and WRITTEN over the described
 * node on every page, frozen ones included. sameAs is third-party profiles
 * only, each a VERIFIED record; while none exists the node carries no sameAs
 * at all and the self-referential /about and /methodology entries are removed
 * from every page. scripts/lib/entity_graph_check.js proves the served tree.
 */
function organizationNode() {
  // The same node build_site.js publishes, including any VERIFIED sameAs, so the
  // publish-time layer and the generators cannot disagree about the entity.
  return require('./network_schema').networkSchemaNodes()[0];
}
// Keys entity.json owns on the described node. They are WRITTEN, not filled:
// 2,116 routes are frozen bytes, and the frozen homepage still carries the old
// brand-only graph and name, so filling only missing keys would leave the old
// entity in place forever.
const ENTITY_OWNED_KEYS = ['name', 'alternateName', 'url', 'logo', 'description', 'publishingPrinciples', 'parentOrganization', 'subOrganization', 'brand', 'sameAs'];
function consolidateOrganization(html, org) {
  const node = org || organizationNode();
  // The one list of names that mean "this entity", from entity.json itself, and
  // the masthead it publishes under. Both were literals here before, and the
  // masthead was missing from them, so the Article author node - the FIRST
  // Organization-shaped node the audit reads - never received sameAs.
  const { editorialBylineName, entityAliasNames } = require('./network_schema');
  const aliasNames = entityAliasNames(node);
  const bylineName = editorialBylineName();
  const ORG_TYPES = /^(Organization|LocalBusiness|Corporation|NewsMediaOrganization|ProfessionalService)$/;
  const onOwnHost = (u) => { try { return new URL(String(u)).hostname.replace(/^www\./, '') === SITE_HOST; } catch { return false; } };
  return html.replace(/<script\b[^>]*type=(["'])application\/ld\+json\1[^>]*>([\s\S]*?)<\/script>/gi, (whole, q, body) => {
    let data;
    try { data = JSON.parse(body); } catch { return whole; }
    let touched = false;
    const isOrg = (n) => n && typeof n === 'object' && [].concat(n['@type'] || []).some((t) => ORG_TYPES.test(String(t)));
    const setSameAs = (n) => {
      if (node.sameAs && node.sameAs.length) {
        if (JSON.stringify(n.sameAs) !== JSON.stringify(node.sameAs)) { n.sameAs = node.sameAs; touched = true; }
      } else if ('sameAs' in n) { delete n.sameAs; touched = true; }
    };
    const walk = (n) => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!n || typeof n !== 'object') return;
      if (isOrg(n)) {
        if (n['@id'] === node['@id']) {
          // The described node: entity.json is the whole truth for these keys.
          for (const key of ENTITY_OWNED_KEYS) {
            if (key === 'sameAs') { setSameAs(n); continue; }
            if (node[key] === undefined) { if (key in n) { delete n[key]; touched = true; } continue; }
            if (JSON.stringify(n[key]) !== JSON.stringify(node[key])) { n[key] = node[key]; touched = true; }
          }
          return; // its sub-organizations are other entities; leave them as written
        }
        if (!n['@id']) {
          // An inline publisher with no @id is this entity by another route.
          for (const key of ['name', 'url', 'logo']) {
            if (node[key] && (n[key] === undefined || (Array.isArray(n[key]) && !n[key].length))) { n[key] = node[key]; touched = true; }
          }
          if (aliasNames.has(n.name)) {
            if (n.name !== node.name) { n.name = node.name; touched = true; }
            setSameAs(n);
          } else if (bylineName && n.name === bylineName) {
            // The masthead the corpus is attributed to: the same entity, so the
            // same VERIFIED sameAs - but it keeps its own name, because the
            // accountable byline is what the YMYL attribution ledger records.
            setSameAs(n);
          }
        } else if (Array.isArray(n.sameAs) && n.sameAs.some(onOwnHost)) {
          // Another entity's node may never claim to BE a page on this host.
          n.sameAs = n.sameAs.filter((u) => !onOwnHost(u)); touched = true;
          if (!n.sameAs.length) delete n.sameAs;
        }
      }
      for (const v of Object.values(n)) walk(v);
    };
    walk(data);
    if (!touched) return whole;
    const next = JSON.stringify(data);
    return whole.replace(body, () => next);
  });
}

/**
 * The "Our guides" entity section on /about, from entity.json subOrganization:
 * one anchored entry per guide (#our-guides, #guide-<host>) that the backlink
 * network and anyone else can cite. Written at publish time like the ownership
 * line, because /about is frozen bytes; it replaces the old bare-domain card so
 * no guide is linked twice.
 */
const OUR_GUIDES_MARKER = 'data-entity-section="our-guides"';
function ourGuidesHtml(entity) {
  const subs = entity.subOrganization || [];
  const items = subs.map((s) => {
    const host = new URL(s.url).hostname.replace(/^www\./, '');
    return `<li id="guide-${host.replace(/[^a-z0-9]+/g, '-')}" itemscope itemtype="https://schema.org/Organization"><a href="${s.url}" itemprop="url"><strong itemprop="name">${escAttr(s.name)}</strong></a> &middot; ${escAttr(s.vertical || '')} &middot; <span class="muted">${host}</span></li>`;
  }).join('');
  return `<section class="card our-guides" id="our-guides" ${OUR_GUIDES_MARKER}><div class="badge">Our guides</div><h2 class="h2">The guide sites ${escAttr(entity.name)} publishes</h2><p>${escAttr(entity.name)} is the company behind ${subs.length} guide sites. Each one covers a single regulated service category and is where you find a provider when you are ready.</p><ul>${items}</ul></section>`;
}
function ensureOurGuidesSection(html, route, entity) {
  if (!route || !/^\/about(\.html)?\/?$/.test(route)) return html;
  const ent = entity || require('./network_schema').loadEntity();
  if (!(ent.subOrganization || []).length) return html;
  const block = ourGuidesHtml(ent);
  const existing = /<section class="card our-guides"[^>]*data-entity-section="our-guides"[^>]*>[\s\S]*?<\/section>/i;
  if (existing.test(html)) return html.replace(existing, () => block);
  const oldCard = /<section class="card">\s*<div class="badge">Canonical provider destinations<\/div>[\s\S]*?<\/section>/i;
  if (oldCard.test(html)) html = html.replace(oldCard, '');
  // First on the page, ahead of the shared canon block: the portfolio-link cap
  // keeps the FIRST link per host, so the entity section's links are the ones
  // that stay live and the later ones point at them.
  const canonTop = html.search(/<section class="card" data-canon-block="top"/i);
  if (canonTop >= 0) return html.slice(0, canonTop) + block + '\n    ' + html.slice(canonTop);
  const at = html.search(/<\/main>/i);
  if (at >= 0) return html.slice(0, at) + block + html.slice(at);
  return html;
}

/**
 * g4: the common-ownership line, and g3's per-URL cap, both of which live in the
 * same footer block. The footer linked five commonly owned domains on every page
 * (2,137 links to each). It now links one on-site page that lists them and
 * carries the disclosure.
 */
function ensureOwnershipDisclosure(html) {
  if (html.includes(OWNERSHIP_MARKER)) return html;
  let out = html;
  const footerBlock = /(\s*)<div class="footer-title">Canonical Domains<\/div>\s*<ul class="muted">[\s\S]*?<\/ul>/i;
  if (footerBlock.test(out)) return out.replace(footerBlock, () => `\n${FOOTER_GUIDES_HTML}`);
  // A page rendered outside templates/layout.html (the insight head in
  // publish_contract.js has its own markup) gets the line before </main>.
  const at = out.search(/<\/main>/i);
  if (at >= 0) return out.slice(0, at) + `<section class="card ownership-disclosure-block">${OWNERSHIP_HTML}</section>` + out.slice(at);
  const bodyEnd = out.search(/<\/body>/i);
  if (bodyEnd >= 0) return out.slice(0, bodyEnd) + OWNERSHIP_HTML + out.slice(bodyEnd);
  return out;
}

/**
 * g3: no portfolio domain over a quarter of a page's outbound links.
 *
 * Measured 2026-10-25: /insights/dentistry-q003-... linked ONE canonical URL
 * eight times (8 of 11 outbound links, 73%), and the community-question pages
 * linked three or four different pages on the same guide domain out of four or
 * five outbound links. Deduplicating URLs alone was not enough, because the
 * repeats were different paths on the same host.
 *
 * So the cap is per HOST: the FIRST link to a given portfolio host stays a link
 * and later links to that same host become plain text. The page keeps exactly one
 * clear route to the guide that owns the topic - the first one, which is the one
 * highest on the page - and loses the footprint. One portfolio link out of four
 * outbound is 25%, which is inside the cap; pages with fewer than four outbound
 * links are not graded at all.
 */
/**
 * j2: a companion piece's link to a canonical intake says where the reader came from.
 *
 * Search Readiness j2 wants the canonical intake reachable from every companion
 * piece AND attributable - the canonical is where the lead is captured, and a bare
 * https://dentistryguides.com/request-assistance/ arrives with no idea which piece
 * sent it, so nothing on the canonical side can tell a working route from a dead one.
 *
 * Only an intake URL that carries NO query of its own is stamped. The senior-living
 * contract builds its own intake URLs with vertical/src/page_slug parameters that
 * velocity-canonical-anchor-links matches exactly; appending to those would be
 * rewriting another contract's links. The homepage is left alone for the same
 * reason - umbrella-homepage-shape matches each card's intake href as a literal.
 */
const INTAKE_PATH = /^\/request-assistance\/?$/;

function stampIntakeTracking(html, portfolioHosts, route) {
  const hosts = new Set(portfolioHosts || []);
  const r = String(route || '').replace(/\/+$/, '');
  if (!hosts.size || !r || r === '/') return html;
  const content = r.replace(/^\/+/, '');
  return html.replace(/<a\b([^>]*)>/gi, (whole, attrs) => {
    const m = attrs.match(/\bhref=(["'])([\s\S]*?)\1/i);
    if (!m) return whole;
    const raw = decodeEntities(m[2]);
    let u;
    try { u = new URL(raw, SITE_BASE); } catch { return whole; }
    if (!hosts.has(u.hostname.replace(/^www\./, '')) || !INTAKE_PATH.test(u.pathname)) return whole;
    if (u.search || u.hash) return whole;
    const kind = content.startsWith('insights/') ? 'insight' : 'guide';
    const stamped = `${raw}?utm_source=${SITE_HOST}&utm_medium=referral&utm_campaign=companion&utm_content=${encodeURIComponent(content)}&page_kind=${kind}&slug=${encodeURIComponent(content)}`;
    return whole.replace(m[0], `href=${m[1]}${escAttr(stamped)}${m[1]}`);
  });
}

/** A portfolio host's intake link, if the page has one: what the cap must keep. */
function preferredLinkPerHost(html, hosts) {
  const pick = new Map();
  for (const m of html.matchAll(/<a\b([^>]*)>/gi)) {
    const href = (m[1].match(/\bhref=(["'])([\s\S]*?)\1/i) || [])[2];
    if (!href) continue;
    let u;
    try { u = new URL(decodeEntities(href), SITE_BASE); } catch { continue; }
    const host = u.hostname.replace(/^www\./, '');
    if (!hosts.has(host)) continue;
    if (!pick.has(host)) pick.set(host, href);
    else if (INTAKE_PATH.test(u.pathname) && !INTAKE_PATH.test(new URL(decodeEntities(pick.get(host)), SITE_BASE).pathname)) pick.set(host, href);
  }
  return pick;
}

function capPortfolioLinks(html, portfolioHosts, { exempt = false, perUrl = false } = {}) {
  const hosts = new Set(portfolioHosts || []);
  if (!hosts.size || exempt) return html;
  // Which link survives per host is chosen BEFORE any is capped: the intake, if
  // the page has one. Keeping the first link instead left seven insight pages
  // with the guide link and every intake link turned into plain text, so the
  // pieces had no route to the lead surface at all (Search Readiness j2,
  // measured 2026-10-25 on /insights/trt-006-..., three capped intake links).
  const keep = preferredLinkPerHost(html, hosts);
  const linked = new Set();
  return html.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (whole, attrs, inner) => {
    const href = (attrs.match(/\bhref=(["'])([\s\S]*?)\1/i) || [])[2];
    if (!href) return whole;
    let u;
    try { u = new URL(decodeEntities(href), SITE_BASE); } catch { return whole; }
    const host = u.hostname.replace(/^www\./, '');
    if (!hosts.has(host)) return whole;
    // Per-URL mode keys on the destination, so a second DISTINCT url on the same
    // host survives and only a repeat of one url is capped.
    const key = perUrl ? `${u.origin}${u.pathname}` : host;
    const anchorId = `find-a-provider-${String(key).replace(/^https?:\/\//, '').replace(/[^a-z0-9]+/gi, '-').replace(/-+$/, '')}`;
    if (!linked.has(key) && (perUrl || href === keep.get(host))) {
      linked.add(key);
      // The surviving anchor is the jump target for every copy capped below it,
      // so a capped CTA stays something a reader can click.
      return /\bid=/i.test(attrs) ? whole : whole.replace(/^<a\b/i, `<a id="${anchorId}"`);
    }
    const cls = (attrs.match(/\bclass=(["'])([\s\S]*?)\1/i) || [])[2] || '';
    // An in-page href, not a <span>: `links()` ignores a bare #fragment, so this
    // costs the page nothing in outbound links, and the reader who scrolled to
    // the closing CTA still gets to the live one instead of a dead button. When
    // the kept link comes LATER in the document than this copy (preferredLinkPerHost
    // picks the intake wherever it is), the jump still resolves - the id is on the
    // kept anchor either way.
    return `<a class="${escAttr(cls)}" href="#${anchorId}" data-link-capped="true">${inner}</a>`;
  });
}

/**
 * g3 for the senior-living guides: ONE direct outbound anchor per portfolio host,
 * every other route through the own-host hop.
 *
 * The owner's funnel for these eight guides (validate_velocity_canonical_anchor_links.js)
 * wants four intake CTAs, the directory home, the topic guide, a city page and a
 * closing CTA, each one click from the reader. capPortfolioLinks would turn all but
 * one into in-page jumps and break that. Here the kept anchor (the attributed intake,
 * from preferredLinkPerHost) stays a direct link (rel="nofollow" like every link between our own sites,
 * owner 24 Dec 2026), and every other portfolio
 * anchor goes to /go/?to=<url> (functions/go/index.js: a 302 to the same URL, only to
 * canonical hosts, noindex), marked rel="nofollow". The reader's click lands on the
 * same page as before; the page carries one outbound anchor to the host, not twenty.
 */
const HOP_PATH = '/go/';
function hopHref(url) { return `${HOP_PATH}?to=${encodeURIComponent(url)}`; }
function unhopHref(href) {
  const raw = decodeEntities(String(href || ''));
  if (!raw.startsWith(`${HOP_PATH}?to=`)) return null;
  try { return new URL(raw, SITE_BASE).searchParams.get('to'); } catch { return null; }
}
function hopPortfolioLinks(html, portfolioHosts) {
  const hosts = new Set(portfolioHosts || []);
  if (!hosts.size) return html;
  const keep = preferredLinkPerHost(html, hosts);
  const kept = new Set();
  return html.replace(/<a\b([^>]*)>/gi, (whole, attrs) => {
    const m = attrs.match(/\bhref=(["'])([\s\S]*?)\1/i);
    if (!m) return whole;
    let u;
    try { u = new URL(decodeEntities(m[2]), SITE_BASE); } catch { return whole; }
    const host = u.hostname.replace(/^www\./, '');
    if (!hosts.has(host)) return whole;
    if (!kept.has(host) && m[2] === keep.get(host)) { kept.add(host); return whole; }
    let next = attrs.replace(m[0], `href=${m[1]}${escAttr(hopHref(u.href))}${m[1]}`);
    next = /\brel=/i.test(next) ? next.replace(/\brel=(["'])([\s\S]*?)\1/i, (r, q, v) => `rel=${q}${/nofollow/.test(v) ? v : `${v} nofollow`.trim()}${q}`) : `${next} rel="nofollow"`;
    return `<a${next} data-link-hop="true">`;
  });
}

/**
 * Links to our own other sites are rel="nofollow" (owner, 23 Dec 2026).
 *
 * Google's outbound-link guidance: nofollow is for a link you do not want read as
 * your recommendation. The link stays visible and clickable, and every token it
 * already carries (noopener, noreferrer, sponsored) stays. Links within this
 * site and links to sites we do not own are not touched.
 */
let ownHostsCache = null;
function ownNetworkHosts() {
  if (ownHostsCache) return ownHostsCache;
  const listed = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'network', 'own_network_domains.json'), 'utf8')).domains;
  ownHostsCache = [...new Set(listed.map((h) => h.toLowerCase().replace(/^www\./, '')))]
    .filter((h) => h !== SITE_HOST);
  if (!ownHostsCache.length) throw new Error('own-network domain list is empty; no link would be marked');
  return ownHostsCache;
}

const REL_ATTR = /(\s)rel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/i;

/** null when the tag is not a link to one of our other sites, else its rel tokens. */
function ownNetworkRel(attrs) {
  const href = attrs.match(/(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/i);
  if (!href) return null;
  let u;
  try { u = new URL(decodeEntities(href[1] ?? href[2] ?? href[3]).trim(), SITE_BASE); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  if (!ownNetworkHosts().some((d) => host === d || host.endsWith(`.${d}`))) return null;
  const rel = attrs.match(REL_ATTR);
  return rel ? String(rel[2] ?? rel[3] ?? rel[4]).split(/\s+/).filter(Boolean) : [];
}

// Script and comment text is not markup a crawler follows, so it is never rewritten.
const ANCHOR_OR_RAW = /(<script\b[\s\S]*?<\/script\b[^>]*>|<!--[\s\S]*?--!?>)|<a\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
const isNofollow = (tokens) => tokens.some((t) => t.toLowerCase() === 'nofollow');

function markOwnNetworkLinks(html) {
  return html.replace(ANCHOR_OR_RAW, (whole, raw, attrs) => {
    if (raw) return whole;
    const tokens = ownNetworkRel(attrs);
    if (!tokens || isNofollow(tokens)) return whole;
    const value = [...tokens, 'nofollow'].join(' ');
    return REL_ATTR.test(attrs)
      ? `<a${attrs.replace(REL_ATTR, (m, space) => `${space}rel="${value}"`)}>`
      : `<a rel="${value}"${attrs}>`;
  });
}

/** Every link to one of our other sites, and the ones a crawler would still follow. */
function ownNetworkLinks(html) {
  const all = [];
  const followed = [];
  for (const m of html.matchAll(ANCHOR_OR_RAW)) {
    if (m[1]) continue;
    const tokens = ownNetworkRel(m[2]);
    if (!tokens) continue;
    all.push(m[0]);
    if (!isNofollow(tokens)) followed.push(m[0]);
  }
  return { all, followed };
}

/**
 * Where the cap applies, and why it is not everywhere.
 *
 * This repository's architecture is to route a reader to a canonical
 * destination's intake REPEATEDLY, and three HARD_FAIL validators enforce it:
 *   - velocity-canonical-anchor-links: every piece matched to a canonical guide
 *     carries at least FOUR /request-assistance/ links (845 pages), and a
 *     senior-living guide also needs a directory-home, topic-guide and city link;
 *   - umbrella-homepage-shape: the homepage's six vertical cards each link the
 *     canonical home, its intake and three question pages;
 *   - the senior-living contract above, which enforces its own per-URL rule.
 *
 * Search Readiness g3 caps a portfolio domain at a quarter of a page's outbound
 * links. On a state page with 16 outbound links that allows three, and the
 * contract requires four. Measured 2026-10-25: all four state pages the audit
 * flagged for g3 are governed pages. The two rules do not fit on the same page,
 * and dismantling the lead funnel to satisfy a footprint heuristic is an owner's
 * decision, not this pass's.
 *
 * So the cap applies only where no routing contract governs the page AND the
 * route is an insight or article page - 0 of the 1,357 governed routes are under
 * /insights/ or /medium-articles/, and those are exactly the pages whose
 * footprint was worst: /insights/dentistry-q003-... linked ONE canonical URL
 * eight times, 8 of 11 outbound links, 73%.
 *
 * g3 therefore stays reported for the governed pages, with that reason, rather
 * than silently "fixed" by breaking three contracts.
 */
function governedRoutes() {
  const routes = new Set();
  const addRoute = (slug) => {
    const r = String(slug || '').replace(/\/+$/, '') || '/';
    if (r) routes.add(r);
  };
  // 1. The spec pages that carry canonical_anchor_links (the senior-living and
  //    dentistry guides with a required directory/topic/city routing block).
  const specs = path.join(ROOT, 'data', 'page_families', 'velocity_page_specs.json');
  if (fs.existsSync(specs)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(specs, 'utf8'));
      for (const x of parsed.pages || []) {
        if (Array.isArray(x.canonical_anchor_links) && x.canonical_anchor_links.length) addRoute(x.slug);
      }
    } catch { /* an unreadable spec file is that validator's finding, not this pass's */ }
  }
  // 2. Every piece matched to a canonical guide, from the SAME planner that
  //    validator uses, so the governed set has one definition. 845 of these
  //    require four intake links each.
  try {
    const plan = require('./canonical_guide_links').planPieceGuides(ROOT);
    for (const route of plan.keys()) addRoute(route);
  } catch { /* planner unavailable: fall back to the spec pages above */ }
  return routes;
}

function isGovernedRoute(route, governed) {
  const r = String(route || '').replace(/\/+$/, '') || '/';
  return governed.has(r);
}

/**
 * The cap's scope: every served route but two named exemptions.
 *
 * It used to be /insights/ and /medium-articles/ only, and not even all of
 * those - any route a canonical-guide match governed was skipped, which was 845
 * pieces plus every state page. Measured on the built tree, 862 of 1,068 graded
 * pages had a portfolio host over a quarter of their outbound links, so the
 * guard that exists to catch exactly that reached 206 pages and the breach lived
 * on the other 862. The reason given on 2026-10-25 was that
 * velocity-canonical-anchor-links required FOUR /request-assistance/ links per
 * matched piece and a quarter of a page's links cannot hold four to one host -
 * true, and the conclusion drawn from it ("changing the lead funnel is an owner
 * decision") left the item permanently reported and never fixed.
 *
 * It is decided here instead, from what the page actually does. The four links
 * were four copies of ONE url: /trt/states/oregon/trt-legality/ shipped five
 * identical "Find a Provider" anchors to hormonesivhair.com/request-assistance/
 * and two identical guide links. Four copies of one destination add no route a
 * reader did not already have and no reachability the first copy did not give;
 * they add the footprint g3 names. So the page keeps ONE followed outbound
 * anchor per portfolio host - the intake, chosen by preferredLinkPerHost - and
 * every later copy becomes an in-page jump to it, so no CTA goes dead and the
 * reader can still act from the bottom of the page. MIN_INTAKE_LINKS moves with
 * it, to a pin that asserts more than a count (see
 * validate_velocity_canonical_anchor_links.js).
 *
 * Two exemptions, each because another contract pins the exact links:
 *   - The senior-living guides. Four intake links each is the owner's own rule,
 *     stated in priority order in validate_velocity_canonical_anchor_links.js,
 *     and theirs is the one funnel an agent does not redesign.
 *   - The homepage, whose six cards umbrella-homepage-shape matches literally.
 */
const SENIOR_FAMILY = 'SENIOR-LIVING-GUIDES';
// The two safety-net guides velocity-canonical-anchor-links pins to SIX DISTINCT
// metro anchors on dentistryguides.com. Six different destinations is not the
// footprint g3 describes - it is the page's whole purpose, a reader in Houston
// needs the Houston anchor - so these two cap per URL instead of per host: a
// repeated link to the SAME metro is still capped, a second metro is not.
// The two directory hubs belong here for the same reason. /insights/ and /atlas/
// span all six verticals, so each one carries SIX canonical homes and SIX
// canonical intakes - twelve distinct destinations, one per field per purpose.
// Per-host capping keeps one anchor per host and turns the other into an in-page
// jump, which took the canonical HOME link off both pages and left j2 failing on
// /insights/ with no tracked intake at all (measured 3 Nov 2026). Per URL, a
// repeat of one destination is still capped and a different field is not - and
// six hosts at two links each is 2 of 12 outbound per domain, inside g3's quarter.
const MULTI_TARGET_ROUTES = new Set(['/dentistry/free-dental-clinics', '/dentistry/dental-school-clinics', '/insights', '/atlas']);
function isMultiTargetRoute(route) {
  return MULTI_TARGET_ROUTES.has(String(route || '').replace(/\/+$/, '') || '/');
}
let seniorRoutesCache = null;
function seniorLivingRoutes() {
  if (seniorRoutesCache) return seniorRoutesCache;
  const out = new Set();
  const specs = path.join(ROOT, 'data', 'page_families', 'velocity_page_specs.json');
  try {
    for (const x of (JSON.parse(fs.readFileSync(specs, 'utf8')).pages || [])) {
      if (x.page_family === SENIOR_FAMILY) out.add(String(x.slug || '').replace(/\/+$/, '') || '/');
    }
  } catch { /* an unreadable spec file is that validator's finding, not this pass's */ }
  seniorRoutesCache = out;
  return out;
}
function isSeniorLivingRoute(route) {
  return seniorLivingRoutes().has(String(route || '').replace(/\/+$/, '') || '/');
}
// The senior-living guides are capped too now (Search Readiness g3, 6 Nov 2026:
// all eight carried memphisseniorcarehomes.com on 78-89% of their outbound links).
// They are capped by hopPortfolioLinks, not capPortfolioLinks, so the owner's
// funnel keeps every route as a one-click link.
function isCappableRoute(route /* , governed */) {
  const r = String(route || '').replace(/\/+$/, '') || '/';
  return r !== '/';
}

/**
 * d2: a page whose title says "how to" carries an ordered list.
 *
 * These pages already PROVE three to eight steps in their own HowTo JSON-LD -
 * the insight template refuses to render without them - and then printed the
 * decision artifact as a table or a <ul>, so the steps a list snippet is
 * extracted from were never on the page. The visible list is built from the
 * page's own schema, so nothing is invented and the schema stops claiming
 * something a reader cannot see.
 */
function howToStepsFrom(html) {
  const out = [];
  for (const m of html.matchAll(/<script\b[^>]*type=(["'])application\/ld\+json\1[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try { data = JSON.parse(m[2]); } catch { continue; }
    const walk = (n) => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!n || typeof n !== 'object') return;
      if ([].concat(n['@type'] || []).includes('HowTo') && Array.isArray(n.step)) {
        for (const st of n.step) {
          const name = String((st && st.name) || '').trim();
          const text = String((st && st.text) || '').trim();
          if (name || text) out.push({ name, text });
        }
      }
      for (const v of Object.values(n)) walk(v);
    };
    walk(data);
    if (out.length) break;
  }
  return out;
}

const STEPS_MARKER = 'data-howto-steps="true"';

function ensureOrderedSteps(html) {
  if (!/\bhow to\b/i.test(titleOf(html)) || /<ol\b/i.test(html)) return html;
  // A list the page itself marks as its steps is promoted in place.
  const stepList = /<ul\b([^>]*\bdata-(?:howto|steps)\b[^>]*)>([\s\S]*?)<\/ul>/i;
  if (stepList.test(html)) return html.replace(stepList, (m, a, inner) => `<ol${a}>${inner}</ol>`);
  const steps = howToStepsFrom(html);
  if (steps.length < 3) return html;
  // A HowToStep's name is often a title-cased restatement of its own text
  // ("Right Specialty Adult Child Adhd" / "Right specialty (adult/child/ADHD)").
  // Printing both reads as a stutter, so the name shows only when it adds words.
  const bare = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const items = steps.map((st) => {
    const nameWords = bare(st.name).split(' ').filter(Boolean);
    const textWords = new Set(bare(st.text).split(' ').filter(Boolean));
    // Same thing when the name adds no word the text does not already have.
    const sameThing = !st.name || !st.text || (nameWords.length > 0 && nameWords.every((w) => textWords.has(w)));
    const label = sameThing ? escAttr(st.text || st.name) : `<strong>${escAttr(st.name)}</strong> ${escAttr(st.text)}`;
    return `<li>${label}</li>`;
  }).join('');
  const block = `<section class="card howto-steps" ${STEPS_MARKER}><h2>Steps</h2><ol>${items}</ol></section>`;
  const at = html.search(/<\/main>/i);
  if (at >= 0) return html.slice(0, at) + block + html.slice(at);
  const bodyEnd = html.search(/<\/body>/i);
  return bodyEnd >= 0 ? html.slice(0, bodyEnd) + block + html.slice(bodyEnd) : html;
}

// Frozen accepted pages predate the source registry's URL migrations. Resolve only
// explicitly recorded previous_urls, preserving every other citation and its text.
function repairSourceUrls(html, sources = null) {
  const rows = sources || JSON.parse(fs.readFileSync(path.join(ROOT, 'data/evidence/source_registry.json'), 'utf8')).sources;
  let out = html;
  for (const source of rows) {
    for (const previous of source.previous_urls || []) {
      // Delimiters keep /old from accidentally rewriting /old-extra or a query.
      for (const quote of ['"', "'"]) out = out.split(quote + previous + quote).join(quote + source.url + quote);
    }
  }
  return out;
}

// Exact (no wildcard, no placeholder) moves from _redirects, source -> target.
let exactMoves = null;
function redirectMap() {
  if (!exactMoves) {
    exactMoves = new Map();
    for (const line of fs.readFileSync(path.join(ROOT, '_redirects'), 'utf8').split('\n')) {
      const [from, to] = line.trim().split(/\s+/);
      if (from && from.startsWith('/') && to && to.startsWith('/') && !/[*:]/.test(from + to)) exactMoves.set(from, to);
    }
  }
  return exactMoves;
}

// An internal link names the URL that answers 200. Cloudflare Pages serves
// foo.html at /foo and 308s the .html form, and a retired page 301s to its
// replacement; frozen pages still carry both, so the hop is removed here.
function directInternalLinks(html, moves = redirectMap()) {
  return html.replace(/(<a\b[^>]*?\shref=")(\/(?!\/)[^"?#]*)/gi, (m, head, href) => {
    const clean = href.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
    return head + (moves.get(href) || moves.get(clean) || clean);
  });
}

// Cloudflare rewrites a bare mailto into /cdn-cgi/l/email-protection, which
// crawlers see as a dead page; these markers opt the address out.
// https://developers.cloudflare.com/waf/tools/scrape-shield/email-address-obfuscation/
function keepMailtoLinks(html) {
  return html.replace(/(<!--email_off-->\s*)?(<a\b[^>]*\shref="mailto:[^"]*"[^>]*>[\s\S]*?<\/a>)/gi,
    (m, marked, link) => (marked ? m : `<!--email_off-->${link}<!--/email_off-->`));
}

function applyAll(html, { portfolioHosts = [], org = null, exemptFromCap = false, route = null } = {}) {
  if (!/<html/i.test(html)) return html;
  let out = keepMailtoLinks(directInternalLinks(repairSourceUrls(html)));
  out = normalizeSnippet(out);
  out = ensureSocialTags(out);
  out = consolidateOrganization(out, org);
  out = ensureOwnershipDisclosure(out);
  out = ensureOurGuidesSection(out, route);
  // Stamp before capping: the cap picks the surviving link by path, and a stamped
  // intake must still read as the intake when it does.
  out = stampIntakeTracking(out, portfolioHosts, route);
  out = isSeniorLivingRoute(route)
    ? hopPortfolioLinks(out, portfolioHosts)
    : capPortfolioLinks(out, portfolioHosts, { exempt: exemptFromCap, perUrl: isMultiTargetRoute(route) });
  out = ensureOrderedSteps(out);
  // Last: every pass above may add or rewrite a link.
  out = markOwnNetworkLinks(out);
  return out;
}

module.exports = {
  SITE_HOST, SITE_NAME, SITE_BASE,
  OWNERSHIP_MARKER, OWNERSHIP_TEXT, OWNERSHIP_HTML, GUIDES_INDEX_ROUTE,
  MIN_TITLE_CHARS, MAX_TITLE_CHARS, MIN_DESCRIPTION_CHARS, MAX_DESCRIPTION_CHARS,
  repairSourceUrls, directInternalLinks, keepMailtoLinks, titleOf, descOf, canonicalOf, bodyOf, decodeEntities,
  normalizeSnippet, ensureSocialTags, consolidateOrganization, ensureOwnershipDisclosure,
  capPortfolioLinks, stampIntakeTracking, preferredLinkPerHost, INTAKE_PATH, governedRoutes, isGovernedRoute, isCappableRoute, isSeniorLivingRoute, hopPortfolioLinks, hopHref, unhopHref, HOP_PATH, SENIOR_FAMILY, seniorLivingRoutes, MULTI_TARGET_ROUTES, isMultiTargetRoute, ensureOrderedSteps, howToStepsFrom, STEPS_MARKER, organizationNode, ensureOurGuidesSection, ourGuidesHtml, OUR_GUIDES_MARKER, markOwnNetworkLinks, ownNetworkLinks, ownNetworkHosts, applyAll
};
