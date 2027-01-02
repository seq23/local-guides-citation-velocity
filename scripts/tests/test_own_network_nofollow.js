'use strict';
// Owner, 23 Dec 2026: every link from this site to another site we own carries
// rel="nofollow", still visible and clickable. Outside links are not touched.
const test = require('node:test');
const assert = require('node:assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const c = require('../lib/served_head_contract');

const ROOT = path.resolve(__dirname, '..', '..');
const page = (body) => `<!doctype html><html><head><title>T</title></head><body><main>${body}</main></body></html>`;

test('a link to a sister guide gets nofollow and keeps its text and href', () => {
  const out = c.markOwnNetworkLinks('<a href="https://dentistryguides.com/free/">Free clinics</a>');
  assert.strictEqual(out, '<a rel="nofollow" href="https://dentistryguides.com/free/">Free clinics</a>');
});

test('existing tokens, subdomains, www and unusual quoting are all handled', () => {
  assert.match(c.markOwnNetworkLinks('<a rel="sponsored noopener" href="https://www.uscisexam.com/x">a</a>'), /rel="sponsored noopener nofollow"/);
  assert.match(c.markOwnNetworkLinks("<a href='https://app.neuroevalguides.com/' rel='noreferrer' class='b'>a</a>"), /rel="noreferrer nofollow" class='b'/);
  assert.match(c.markOwnNetworkLinks('<a data-rel="x" href="//hormonesivhair.com/">a</a>'), /<a rel="nofollow" data-rel="x"/);
  assert.match(c.markOwnNetworkLinks('<a title="2 > 1" href="https://theaccidentguides.com/">a</a>'), /<a rel="nofollow" title="2 > 1"/);
});

test('outside links, same-site links, look-alike hosts and script text are byte-identical', () => {
  const html = [
    '<a href="https://www.cms.gov/x" rel="noopener">CMS</a>',
    '<a href="/dentistry/">here</a>',
    '<a href="https://theindustryguides.com/about/">about</a>',
    '<a href="https://notdentistryguides.com/">look-alike</a>',
    '<a href="https://dentistryguides.com.example.org/">look-alike</a>',
    '<a href="mailto:info@dentistryguides.com">mail</a>',
    '<script>var s = \'<a href="https://dentistryguides.com/">x</a>\';</script>',
    '<script>var t = \'<a href="https://dentistryguides.com/">y</a>\';</script >',
  ].join('');
  assert.strictEqual(c.markOwnNetworkLinks(html), html);
});

test('running the pass twice changes nothing the second time', () => {
  const once = c.markOwnNetworkLinks('<a href="https://dentistryguides.com/">a</a>');
  assert.strictEqual(c.markOwnNetworkLinks(once), once);
});

test('every guide host in entity.json is on the list and this site is not', () => {
  const hosts = c.ownNetworkHosts();
  for (const brand of c.organizationNode().brand) {
    assert.ok(hosts.includes(new URL(brand.url).hostname.replace(/^www\./, '')), brand.url);
  }
  assert.ok(!hosts.includes(c.SITE_HOST));
});

test('the served-page contract marks the link, not only the helper', () => {
  const out = c.applyAll(page('<a href="https://dentistryguides.com/a/">a</a>'), { route: '/x', exemptFromCap: true });
  assert.deepStrictEqual(c.ownNetworkLinks(out).followed, []);
  assert.strictEqual(c.ownNetworkLinks(out).all.length >= 1, true);
});

test('an internal link points at the URL that answers, not at a redirect', () => {
  const moves = new Map([['/insights/old', '/neuro/']]);
  const out = c.directInternalLinks(
    '<a href="/insights/a.html">a</a><a class="x" href="/insights/old.html#top">b</a>'
    + '<a href="/dentistry/index.html">c</a><a href="https://example.com/x.html">d</a><a href="//example.com/y.html">e</a>', moves);
  assert.strictEqual(out,
    '<a href="/insights/a">a</a><a class="x" href="/neuro/#top">b</a>'
    + '<a href="/dentistry/">c</a><a href="https://example.com/x.html">d</a><a href="//example.com/y.html">e</a>');
  assert.match(c.applyAll(page('<a href="/insights/a.html">a</a>'), { route: '/x', exemptFromCap: true }), /href="\/insights\/a">a</);
});

test('a mailto link is opted out of Cloudflare email obfuscation, once', () => {
  const once = c.applyAll(page('<a href="mailto:hello@theindustryguides.com">mail</a>'), { route: '/x', exemptFromCap: true });
  assert.match(once, /<!--email_off--><a href="mailto:hello@theindustryguides\.com">mail<\/a><!--\/email_off-->/);
  assert.strictEqual(c.keepMailtoLinks(once), once);
});

test('the check the build runs names a followed own-network link', () => {
  assert.strictEqual(c.ownNetworkLinks('<a href="https://dentistryguides.com/">a</a>').followed.length, 1);
  assert.strictEqual(c.ownNetworkLinks('<a rel="nofollow" href="https://dentistryguides.com/">a</a>').followed.length, 0);
});

// The real publish pass over a small served tree, using the committed
// senior-living page shape it refuses to run without.
test('the build pass rewrites dist/ and every own-network link there is nofollow', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'own-nofollow-'));
  const senior = [...c.seniorLivingRoutes()][0];
  const write = (route, html) => {
    const file = path.join(out, route, 'index.html');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, html);
    return file;
  };
  const two = '<a href="https://memphisseniorcarehomes.com/a/">a</a><a href="https://memphisseniorcarehomes.com/b/">b</a>';
  write(senior, page(two));
  const plain = write('dentistry/free-dental-clinics', page('<a href="https://dentistryguides.com/clinics/">clinics</a><a href="https://www.hrsa.gov/" rel="noopener">HRSA</a>'));
  const run = cp.spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'install_served_head_contract.js')], {
    env: { ...process.env, PAGES_OUT_DIR: out }, encoding: 'utf8',
  });
  assert.strictEqual(run.status, 0, run.stderr);
  const html = fs.readFileSync(plain, 'utf8');
  assert.match(html, /<a rel="nofollow"[^>]* href="https:\/\/dentistryguides\.com\/clinics\/">clinics<\/a>/);
  assert.match(html, /<a href="https:\/\/www\.hrsa\.gov\/" rel="noopener">HRSA<\/a>/);
  assert.deepStrictEqual(c.ownNetworkLinks(html).followed, []);

  // The same pass with the marking undone, so nothing else is wrong: the build must stop.
  write(senior, page(two));
  write('dentistry/free-dental-clinics', page('<a href="https://dentistryguides.com/clinics/">clinics</a>'));
  const stub = path.join(out, 'unmark.js');
  fs.writeFileSync(stub, `const m = require(${JSON.stringify(path.join(ROOT, 'scripts', 'lib', 'served_head_contract.js'))}); const real = m.applyAll; m.applyAll = (html, opts) => real(html, opts).replace(/ rel="nofollow"/g, '');`);
  const broken = cp.spawnSync(process.execPath, ['-r', stub, path.join(ROOT, 'scripts', 'install_served_head_contract.js')], {
    env: { ...process.env, PAGES_OUT_DIR: out }, encoding: 'utf8',
  });
  assert.strictEqual(broken.status, 1, 'the build passed a followed own-network link');
  assert.match(broken.stderr, /without rel="nofollow"/);
  // A run that sees no own-network link at all has checked nothing: it must stop too.
  write(senior, page(two));
  const blind = path.join(out, 'blind.js');
  fs.writeFileSync(blind, `require(${JSON.stringify(path.join(ROOT, 'scripts', 'lib', 'served_head_contract.js'))}).ownNetworkLinks = () => ({ all: [], followed: [] });`);
  const inert = cp.spawnSync(process.execPath, ['-r', blind, path.join(ROOT, 'scripts', 'install_served_head_contract.js')], {
    env: { ...process.env, PAGES_OUT_DIR: out }, encoding: 'utf8',
  });
  assert.strictEqual(inert.status, 1, 'the build passed with no own-network link inspected');
  assert.match(inert.stderr, /inspected nothing/);
  // An empty domain list would mark nothing: the build must stop and say why.
  write(senior, page(two));
  const empty = path.join(out, 'empty.js');
  fs.writeFileSync(empty, `const fs = require('fs'); const real = fs.readFileSync; fs.readFileSync = (file, ...rest) => (String(file).endsWith('own_network_domains.json') ? '{"domains":[]}' : real(file, ...rest));`);
  const listless = cp.spawnSync(process.execPath, ['-r', empty, path.join(ROOT, 'scripts', 'install_served_head_contract.js')], {
    env: { ...process.env, PAGES_OUT_DIR: out }, encoding: 'utf8',
  });
  assert.notStrictEqual(listless.status, 0, 'the build passed with an empty own-network domain list');
  assert.match(listless.stderr, /own-network domain list is empty/);
  fs.rmSync(out, { recursive: true, force: true });
});
