#!/usr/bin/env node
'use strict';
// Section labels become real questions, or stay labels; never "What should I know about <label>?".
const assert = require('assert');
const { questionHeadings } = require('../lib/rescue_page_shape');
const h2 = (t) => `<h2 class="h2">${t}</h2>`;
const cases = [
  ['Use the official guide for local next steps', 'Where do I go for local next steps?'],
  ['What should I know about red flags to watch?', 'Which warning signs should I watch for?'],
  ['What should I know about find a TRT &amp; Hair provider?', 'How do I find a TRT &amp; Hair provider?'],
  ['What this answer is based on?', 'What is this answer based on?'],
  ['What should I know about an unlisted label?', 'An unlisted label'],
  ['Unlisted label', 'Unlisted label'],
];
for (const [from, to] of cases) {
  const out = questionHeadings(h2(from));
  assert.strictEqual(out, h2(to), from);
  assert.strictEqual(questionHeadings(out), out, `idempotent: ${from}`);
}
const body = '<section><p>Kept text.</p></section>';
assert.strictEqual(questionHeadings(body), body);
console.log(`PASS question headings: ${cases.length} cases`);
