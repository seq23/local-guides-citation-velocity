'use strict';

// One home for the small HTML and text jobs scripts kept re-writing as one-off
// regex chains (CodeQL found 40+ copies, 10 Dec 2026). Every removal here runs
// to a fixed point, so input built to survive one pass ("<scr<script>ipt>",
// "<!<!-- -->-- -->") cannot leave a tag or comment behind, and decoding is one
// pass, so "&amp;lt;" becomes the text "&lt;", never "<".
//
// No parser dependency on purpose: several workflows run these scripts without
// `npm ci`, so a required package would crash them.

const TAG = /<[^>]*>/g;
const COMMENT = /<!--(?:>|->|[\s\S]*?--!?>|[\s\S]*$)/g;

// Replace `pattern` until the string stops changing. Every caller removes a
// match of two or more characters and puts back at most one, so each round
// shortens the string and the loop ends.
function replaceUntilStable(value, pattern, replacement = '') {
  if (!(pattern instanceof RegExp) || !pattern.global) throw new TypeError('replaceUntilStable needs a global RegExp');
  if (String(replacement).length > 1) throw new RangeError('replaceUntilStable replacement must be at most one character');
  let out = String(value == null ? '' : value);
  let prev;
  do {
    prev = out;
    out = out.replace(pattern, replacement);
  } while (out !== prev);
  return out;
}

function elementPattern(tags) {
  const names = [].concat(tags).map((t) => String(t).toLowerCase());
  if (!names.length || names.some((t) => !/^[a-z][a-z0-9-]*$/.test(t))) throw new TypeError(`bad tag name list: ${names.join(',')}`);
  // Closing tag allows attributes/whitespace ("</script >", "</script\nfoo>"),
  // and an element that is never closed runs to the end, as a browser reads it.
  return new RegExp(`<(${names.join('|')})\\b[^>]*>[\\s\\S]*?(?:<\\/\\1\\b[^>]*>|$)`, 'gi');
}

// Remove whole elements (open tag, content, close tag), e.g. script and style.
function removeElements(html, tags, replacement = ' ') {
  return replaceUntilStable(html, elementPattern(tags), replacement);
}

// Remove elements whose open tag matches `openTagTest` (e.g. one class or
// attribute), with their content; used to take out tags a build installed.
function removeMatchingElements(html, tag, openTagTest, replacement = '') {
  const pattern = elementPattern([tag]);
  let out = String(html == null ? '' : html);
  let prev;
  do {
    prev = out;
    out = out.replace(pattern, (whole) => {
      const open = whole.slice(0, whole.indexOf('>') + 1);
      return openTagTest.test(open) ? replacement : whole;
    });
  } while (out !== prev);
  return out;
}

function removeComments(html, replacement = '') {
  return replaceUntilStable(html, COMMENT, replacement);
}

function stripTags(html, replacement = ' ') {
  return replaceUntilStable(html, TAG, replacement);
}

const CORE_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

// One-pass decode of named and numeric entities. `extra` adds names a caller
// wants (e.g. { mdash: '—', rsquo: "'" }); unknown names are left as written.
function decodeEntities(value, extra = {}) {
  const named = { ...CORE_ENTITIES, ...extra };
  return String(value == null ? '' : value).replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, name) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    const hit = Object.prototype.hasOwnProperty.call(named, name) ? named[name]
      : Object.prototype.hasOwnProperty.call(named, name.toLowerCase()) ? named[name.toLowerCase()] : undefined;
    return hit === undefined ? whole : hit;
  });
}

// Visible text of an HTML fragment: script/style (and any extra elements)
// removed, comments removed, tags replaced by a space, entities decoded once,
// whitespace collapsed.
function htmlToText(html, { drop = [], extraEntities } = {}) {
  let s = removeComments(String(html == null ? '' : html), ' ');
  s = removeElements(s, ['script', 'style', ...drop], ' ');
  s = stripTags(s, ' ');
  return decodeEntities(s, extraEntities).replace(/\s+/g, ' ').trim();
}

// Text for an HTML text node.
function escapeText(value) {
  return String(value == null ? '' : value).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
}

// Text for a quoted HTML attribute value (either quote style).
function escapeAttr(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// A Markdown table cell: backslash first, then the pipe, so "\|" in the input
// cannot end the cell.
function escapeTableCell(value) {
  return String(value == null ? '' : value).replace(/[\\|]/g, (c) => `\\${c}`);
}

function escapeRegExp(value) {
  return String(value == null ? '' : value).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

// Host of a URL, or of a bare "host/path" string; '' when it is not a web URL.
function hostOf(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw.replace(/^\/\//, '')}`);
    return /^https?:$/.test(url.protocol) ? url.hostname.toLowerCase().replace(/\.$/, '') : '';
  } catch {
    return '';
  }
}

// True when the URL's host is `domain` or a subdomain of it. Never a substring
// test: "evil.com/?x=good.com" and "good.com.evil.com" are not good.com.
function hostIs(value, domain) {
  const host = hostOf(value);
  const want = String(domain || '').toLowerCase().replace(/^\.+|\.+$/g, '');
  return Boolean(host && want) && (host === want || host.endsWith(`.${want}`));
}

module.exports = {
  replaceUntilStable,
  removeElements,
  removeMatchingElements,
  removeComments,
  stripTags,
  decodeEntities,
  htmlToText,
  escapeText,
  escapeAttr,
  escapeTableCell,
  escapeRegExp,
  hostOf,
  hostIs,
};
