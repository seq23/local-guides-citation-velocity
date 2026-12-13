'use strict';
/**
 * THE TERMS OF USE AND THE CRISIS LINE for theindustryguides.com: the one place both are decided.
 *
 * Same terms as the six guide sites (seq23/local-guides-generator #216, counsel gap pass 12 Dec 2026,
 * legal-counsel-panel card, personal counsel last): general information only, AI-drafted content can
 * be wrong, no guarantee, listings are not endorsements, liability capped at the greater of what the
 * reader paid (nothing) or $100. data/terms/terms.json is that repo's data/global_pages/terms.json,
 * copied byte for byte; only its tokens are filled here.
 *
 * The hub hosts neuro content (the /neuro/ hub, ADHD, autism and school evaluation pages), read by the
 * same families as neuroevalguides.com, so like that site every footer and /terms carry the 988 line
 * word for word.
 *
 * scripts/build_site.js renders /terms.html from termsInnerHtml(). Most served pages are frozen
 * accepted bytes, so the footer link and the 988 line are a publish-time pass over dist/
 * (applyToServedPage, called from scripts/install_served_head_contract.js), on the same reasoning as
 * the ownership line. scripts/lib/site_terms_check.js holds all of it on the built pages.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const TERMS_JSON = path.join(ROOT, 'data', 'terms', 'terms.json');

// Served at /terms (Cloudflare Pages drops .html), like /privacy and /disclaimer.
const TERMS_FILE = 'terms.html';
const TERMS_SLUG = '/terms.html';
const TERMS_HREF = '/terms';

const TOKENS = Object.freeze({
  BRAND_NAME: 'The Industry Guides',
  PARENT_COMPANY: 'The Industry Guides',
  CONTACT_EMAIL: 'hello@theindustryguides.com',
});

// Pinned word for word (a safety text), the same line as local-guides-generator scripts/lib/site_terms.js.
const CRISIS_LINE = 'In crisis? Call or text 988';
const CRISIS_LINE_HTML = '<strong>' + CRISIS_LINE + '</strong> (the 988 Suicide &amp; Crisis Lifeline, US) any time, day or night. In an emergency, call 911.';
const CRISIS_MARKER = 'data-crisis-line="true"';
const FOOTER_TERMS_MARKER = 'data-terms-link="true"';

function loadTerms() {
  return JSON.parse(fs.readFileSync(TERMS_JSON, 'utf8'));
}

function fill(s) {
  return String(s)
    .split('%%BRAND_NAME%%').join(TOKENS.BRAND_NAME)
    .split('%%PARENT_COMPANY%%').join(TOKENS.PARENT_COMPANY)
    .split('%%CONTACT_EMAIL%%').join(TOKENS.CONTACT_EMAIL);
}

/** Title and meta for the page, tokens filled. */
function termsMeta(terms = loadTerms()) {
  return { title: fill(terms.meta_title).replace(/\s*\|\s*The Industry Guides$/, ''), description: fill(terms.meta_description) };
}

/**
 * The page body: the shared wording, tokens filled, with the hub's card and heading classes.
 * Throws if a token is left unfilled, so a new token in the shared file cannot ship raw.
 */
function termsInnerHtml(terms = loadTerms()) {
  const crisis = '<section class="card" ' + CRISIS_MARKER + '>\n  <p>' + CRISIS_LINE_HTML + '</p>\n</section>';
  const html = fill(terms.main_html)
    .split('%%CRISIS_LINE%%').join(crisis)
    .replace(/<section class="(?:hero|section)"/g, '<section class="card"')
    .replace(/<p class="kicker">/g, '<p class="badge">')
    .replace(/<h1>/g, '<h1 class="h1">')
    .replace(/<h2>/g, '<h2 class="h2">');
  const left = html.match(/%%[A-Z_]+%%/);
  if (left) throw new Error(`site_terms: unfilled token ${left[0]} in data/terms/terms.json`);
  return html;
}

const FOOTER_LINK_HTML = `<a href="${TERMS_HREF}" ${FOOTER_TERMS_MARKER}>Terms</a>`;
const FOOTER_CRISIS_HTML = `<p class="muted small" ${CRISIS_MARKER}>${CRISIS_LINE_HTML}</p>`;
const FOOTER_CRISIS_UH_HTML = `<p class="uh-wrap uh-byline muted small" ${CRISIS_MARKER}>${CRISIS_LINE_HTML}</p>`;

/**
 * Publish-time pass: every served page footer links /terms and carries the 988 line.
 * A page with no footer (404, the insights index) gets a small one. Idempotent.
 */
function applyToServedPage(html) {
  if (!/<html/i.test(html)) return html;
  const footerRe = /<footer\b[^>]*class="[^"]*\bsite-footer\b[^"]*"[^>]*>[\s\S]*?<\/footer>/gi;
  if (!footerRe.test(html)) {
    const at = html.search(/<\/body>/i);
    if (at < 0) return html;
    const foot = `<footer class="site-footer" data-terms-footer="true"><div class="container"><p class="muted small"><a href="/about">About</a> · <a href="/disclaimer">Disclaimer</a> · <a href="/privacy">Privacy</a> · ${FOOTER_LINK_HTML}</p>${FOOTER_CRISIS_HTML}</div></footer>`;
    return html.slice(0, at) + foot + html.slice(at);
  }
  footerRe.lastIndex = 0;
  return html.replace(footerRe, (foot) => {
    let out = foot;
    if (!/href=["']\/terms(?:\.html)?["']/i.test(out)) {
      if (/<a href="\/privacy">Privacy<\/a>/.test(out)) {
        // A dot-separated line (layout, insight head) gets " · Terms"; the umbrella row gets a sibling link.
        const dotted = /<a href="\/privacy">Privacy<\/a>(?=\s*<\/p>)/.test(out);
        out = out.replace('<a href="/privacy">Privacy</a>', `<a href="/privacy">Privacy</a>${dotted ? ' · ' : '\n      '}${FOOTER_LINK_HTML}`);
      } else {
        out = out.replace(/<\/footer>$/i, `<p class="muted small">${FOOTER_LINK_HTML}</p></footer>`);
      }
    }
    if (!out.includes(CRISIS_MARKER)) {
      // The umbrella homepage footer centres its rows with uh-wrap; elsewhere the line goes
      // inside the footer's container when it has one, so it lines up with the rest.
      out = /\buh-footer\b/.test(out)
        ? out.replace(/<\/footer>$/i, `${FOOTER_CRISIS_UH_HTML}</footer>`)
        : /<\/div>\s*<\/footer>$/i.test(out)
        ? out.replace(/<\/div>(\s*)<\/footer>$/i, `${FOOTER_CRISIS_HTML}</div>$1</footer>`)
        : out.replace(/<\/footer>$/i, `${FOOTER_CRISIS_HTML}</footer>`);
    }
    return out;
  });
}

module.exports = {
  TERMS_FILE, TERMS_SLUG, TERMS_HREF, TOKENS, CRISIS_LINE, CRISIS_LINE_HTML, CRISIS_MARKER,
  FOOTER_TERMS_MARKER, FOOTER_LINK_HTML, FOOTER_CRISIS_HTML, FOOTER_CRISIS_UH_HTML, loadTerms, termsMeta, termsInnerHtml, applyToServedPage,
};
