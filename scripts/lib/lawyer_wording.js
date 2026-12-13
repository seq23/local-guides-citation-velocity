'use strict';
// Lawyer wording (risk R-ADV-03; legal-ethics counsel, 12 Dec 2026). A heading, link, list item or
// title that STARTS with "Best", "Top", "Top-rated", "Highly reviewed/rated", "Expert", "Leading" or
// "Premier" before a lawyer word reads as our own ranking claim, so it is rewritten to neutral
// wording at the last build pass and the validator fails on any left. A question in a sentence
// ("how do I find the best lawyer") and a member of the public's quoted question name no firm and
// are not a claim, so they stay.
const CLAIM_RE = /^(\s*)(?:the\s+)?(best|top[- ]rated|top|highly[- ](?:reviewed|rated)|expert|leading|premier)\s+((?:[A-Za-z'’-]+\s+){0,4}?(?:lawyers?|attorneys?|law firms?|counsel)\b)/i;

function neutral(text) {
  const m = text.match(CLAIM_RE);
  if (!m) return text;
  const plural = /(lawyers|attorneys|firms)$/i.test(m[3]);
  const word = plural ? 'hoosing ' : /^[aeiou]/i.test(m[3]) ? 'hoosing an ' : 'hoosing a ';
  const lead = (m[2][0] === m[2][0].toUpperCase() ? 'C' : 'c') + word;
  return m[1] + lead + m[3] + text.slice(m[0].length);
}

// Text nodes only: never inside a tag, an attribute, a URL, a script or a style.
function eachText(html, fn) {
  const parts = html.split(/(<script[\s\S]*?<\/script[^>]*>|<style[\s\S]*?<\/style[^>]*>|<[^>]*>)/i);
  return parts.map((p, i) => (i % 2 === 1 ? p : fn(p))).join('');
}

// Best / Top Rated / Highly Reviewed variants of one search become the same line: keep the first.
function dedupeListItems(html) {
  return html.replace(/<ul\b[^>]*>[\s\S]*?<\/ul>/gi, (ul) => {
    const seen = new Set();
    return ul.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (li, inner) => {
      const key = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
      if (!/^choosing an? /.test(key)) return li;
      if (seen.has(key)) return '';
      seen.add(key);
      return li;
    });
  });
}

function neutralizeLawyerClaims(html) {
  const out = eachText(html, neutral);
  return out === html ? html : dedupeListItems(out);
}

function lawyerClaims(html) {
  const out = [];
  eachText(html, (t) => { const m = t.match(CLAIM_RE); if (m) out.push(m[0].trim()); return t; });
  return out;
}

module.exports = { CLAIM_RE, neutral, neutralizeLawyerClaims, lawyerClaims };
