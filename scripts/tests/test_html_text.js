'use strict';
// Unit tests for scripts/lib/html_text.js, the one shared helper behind every
// HTML text, escape and host check (CodeQL sweep, 10 Dec 2026).
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../lib/html_text');

test('stripTags leaves no tag behind on nested input', () => {
  assert.doesNotMatch(h.stripTags('<scr<script>ipt>alert(1)</script>', ''), /<script/i);
  assert.doesNotMatch(h.stripTags('<<b>script>x', ''), /<script/i);
  assert.equal(h.stripTags('<p>Hello <b>you</b></p>', ' ').replace(/\s+/g, ' ').trim(), 'Hello you');
});

test('removeElements drops script and style, any close-tag shape, nested or unclosed', () => {
  const out = h.removeElements('a<script>x</script >b<SCRIPT type="t">y</script\nfoo>c<style>z</style>d', ['script', 'style'], '');
  assert.equal(out, 'abcd');
  assert.doesNotMatch(h.removeElements('<scr<script>1</script>ipt>alert(1)</script>', ['script'], ''), /<script/i);
  assert.equal(h.removeElements('keep<script>never closed', ['script'], ''), 'keep');
  assert.equal(h.removeElements('<scripts>not a script</scripts>', ['script'], ''), '<scripts>not a script</scripts>');
});

test('removeComments handles nested, --!> and abrupt comments', () => {
  assert.doesNotMatch(h.removeComments('<!<!--- -->-->x'), /<!--/);
  assert.equal(h.removeComments('a<!-- x --!>b'), 'ab');
  assert.equal(h.removeComments('a<!-->b'), 'ab');
  assert.equal(h.removeComments('a<!-- open forever'), 'a');
});

test('removeMatchingElements removes only tags whose open tag matches', () => {
  const html = '<script data-clarity-loader src="/a.js"></script><script src="/keep.js"></script>';
  assert.equal(h.removeMatchingElements(html, 'script', /data-clarity-loader/), '<script src="/keep.js"></script>');
  const nested = '<script data-x><script data-x></script></script>';
  assert.doesNotMatch(h.removeMatchingElements(nested, 'script', /data-x/), /data-x/);
});

test('decodeEntities decodes once, never twice', () => {
  assert.equal(h.decodeEntities('&amp;lt;b&amp;gt;'), '&lt;b&gt;');
  assert.equal(h.decodeEntities('Tom &amp; Jerry&#39;s &quot;x&quot; &lt;3 &#x27;y&#x27; &#8212;'), 'Tom & Jerry\'s "x" <3 \'y\' —');
  assert.equal(h.decodeEntities('a&nbsp;b &unknown; &#0;'), 'a b &unknown; &#0;');
  assert.equal(h.decodeEntities('&mdash;&rsquo;', { mdash: '—', rsquo: "'" }), "—'");
});

test('htmlToText gives visible text only', () => {
  assert.equal(h.htmlToText('<p>A &amp;lt; B</p><script>evil()</script><!-- c --><style>s{}</style>'), 'A &lt; B');
});

test('escapeAttr closes every way out of a quoted attribute', () => {
  assert.equal(h.escapeAttr(`"><img src=x onerror='1'>&`), '&quot;&gt;&lt;img src=x onerror=&#39;1&#39;&gt;&amp;');
  assert.equal(h.escapeText('a < b & "c"'), 'a &lt; b &amp; "c"');
});

test('escapeTableCell escapes the backslash before the pipe', () => {
  assert.equal(h.escapeTableCell('a|b'), 'a\\|b');
  assert.equal(h.escapeTableCell('a\\|b'), 'a\\\\\\|b');
});

test('escapeRegExp makes any string a literal pattern', () => {
  for (const s of ['a.b/c', 'x+y*(z)?', '[a]{1}^$|\\']) assert.ok(new RegExp(`^${h.escapeRegExp(s)}$`).test(s), s);
  assert.ok(!new RegExp(h.escapeRegExp('a.b')).test('axb'));
});

test('hostIs is an exact or subdomain host match, never a substring', () => {
  assert.equal(h.hostIs('https://theindustryguides.com/x', 'theindustryguides.com'), true);
  assert.equal(h.hostIs('https://www.theindustryguides.com/', 'theindustryguides.com'), true);
  assert.equal(h.hostIs('theindustryguides.com/path', 'theindustryguides.com'), true);
  assert.equal(h.hostIs('https://evil.com/?x=theindustryguides.com', 'theindustryguides.com'), false);
  assert.equal(h.hostIs('https://theindustryguides.com.evil.com/', 'theindustryguides.com'), false);
  assert.equal(h.hostIs('https://nottheindustryguides.com/', 'theindustryguides.com'), false);
  assert.equal(h.hostIs('javascript:alert("theindustryguides.com")', 'theindustryguides.com'), false);
  assert.equal(h.hostIs('', 'theindustryguides.com'), false);
});

test('replaceUntilStable refuses a pattern or replacement that could loop', () => {
  assert.throws(() => h.replaceUntilStable('x', /x/, ''), TypeError);
  assert.throws(() => h.replaceUntilStable('x', /x/g, 'xx'), RangeError);
});

// The real call sites, not only the helper.
test('entity backlink watch counts a link back only when a URL is on our host', () => {
  const { linksBack } = require('../authority/entity_backlink_watch');
  assert.equal(linksBack('<a href="https://theindustryguides.com/">site</a>'), true);
  assert.equal(linksBack('{"url":"https:\\/\\/www.theindustryguides.com\\/about"}'), true);
  assert.equal(linksBack('<a href="https://evil.com/?ref=theindustryguides.com">x</a>'), false);
  assert.equal(linksBack('<a href="https://theindustryguides.com.evil.com/">x</a>'), false);
});

test('installClarity removes a build-installed tag even when it is nested to survive one pass', () => {
  const { installClarity } = require('../lib/clarity_page');
  const tag = '<script data-clarity-loader src="/assets/clarity-loader.js" defer></script>';
  const hidden = '<scr<script data-clarity-loader></script>ipt data-clarity-loader src="/assets/clarity-loader.js"></script>';
  const out = installClarity(`<html><head>${hidden}</head><body><p>Guide</p></body></html>`, tag);
  assert.doesNotMatch(out, /clarity-loader/);
});

test('brand separation scans every file that names the Resend API host', () => {
  const { sendsViaResend } = require('../lib/brand_separation');
  assert.equal(sendsViaResend("fetch('https://api.resend.com/emails', opts)"), true);
  assert.equal(sendsViaResend('const API = "https://api.resend.com"; fetch(API + "/emails")'), true);
  assert.equal(sendsViaResend('RESEND_HOST=api.resend.com'), true);
  assert.equal(sendsViaResend('https://api.resend.com.example.org/'), false);
  assert.equal(sendsViaResend('https://xapi.resend.com/'), false);
  assert.equal(sendsViaResend('no sender here'), false);
});
