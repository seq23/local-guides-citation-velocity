#!/usr/bin/env node
/**
 * Behaviour pins for scripts/lib/free_llm_router.mjs, on a stub model plan and a
 * stubbed fetch (no network, no key). Run by validate_site_hygiene (zero_paid_llm).
 *
 * chatFree is a thin call to the shared reader (search-loop/free-reader, the model
 * plan's kind 4): these pins run the REAL reader and prove every outage ends in a
 * named stop and every cost or off-plan model throws. chatOnce is the dispatch-only
 * probes' per-model call; its pins replay the 16 Oct 2026 failures (WPP-llm #42/#43:
 * a swallowed body timeout and a reasoning trace eating max_tokens both looked like
 * empty answers) and the $0 guarantees, on the plan's model names.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resetFreeReader } from 'search-loop/free-reader';
import {
  loadRouting, policyErrors, withPlan, freeModelIds, readPanelSync, chatFree, chatOnce, checkPlan, keyRefused, receipt, PING,
  PolicyError, PaidCallRefused, CostViolation, PaidCostError, PLAN_KIND,
} from '../lib/free_llm_router.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FREE = 'test/free-model:free';
const FREE2 = 'test/second-model:free';
const plan = {
  version: 1, cooldownMinutes: 1, geminiKeyPool: ['ZP_TEST_GEMINI_KEY'],
  models: { gemini_free: ['gemini-test'], openrouter_free: [FREE, FREE2], workers_ai: '@cf/test' },
  lanes: { gemini_free: { pay: 'free' }, openrouter_free: { pay: 'free' }, claude_api: { pay: 'capped' } },
  kinds: { 4: { name: 'public_bulk', order: [{ lane: 'gemini_free' }, { lane: 'openrouter_free' }, { lane: 'claude_api' }] } },
};
const base = loadRouting(ROOT);
const cfg = withPlan(loadRouting(ROOT), plan);
const ids = freeModelIds(cfg);
const msg = [{ role: 'user', content: 'x' }];
const env = { OPENROUTER_API_KEY: 'k' };
const quiet = () => {};

let n = 0;
const t = async (name, fn) => { await fn(); n += 1; console.log(`  ok ${name}`); };

// ---------------------------------------------------------------- the shared reader
const reply = (status, body) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const viaReader = async (o) => { resetFreeReader(); return chatFree(cfg, { messages: msg, plan, env, read: (a) => import('search-loop/free-reader').then((m) => m.freeRead({ ...a, log: quiet })), ...o }); };

await t('the routing config carries no model list, and the router refuses one', () => {
  assert.equal('models' in base, false, 'config/llm_routing.json still lists models');
  assert.deepEqual(policyErrors(base), []);
  assert.match(policyErrors({ ...base, models: [{ id: 'openai/gpt-4o-mini' }] }).join(), /model plan .* is the only model list/);
  assert.equal(PLAN_KIND, 4);
});

await t('a non-$0 policy or a model list is refused before any call', async () => {
  for (const bad of [{ ...base, policy: { ...base.policy, max_cost_usd: 0.01 } }, { ...base, policy: { ...base.policy, paid_fallback: true } }, { ...base, policy: { ...base.policy, web_plugin_allowed: true } }, { ...base, models: [{ id: FREE }] }]) {
    let fetched = false;
    await assert.rejects(chatFree(bad, { messages: msg, plan, env, fetchImpl: async () => { fetched = true; return reply(200, {}); } }), PolicyError);
    assert.equal(fetched, false);
  }
});

await t('every free lane down is NAMED STOP NO_FREE_MODEL, and only the plan\'s $0 lane is called', async () => {
  const calls = [];
  const r = await viaReader({ fetchImpl: async (url) => { calls.push(String(url)); return reply(503, { error: { message: 'down' } }); } });
  assert.equal(r.ok, false); assert.equal(r.stop, 'NO_FREE_MODEL', JSON.stringify(r));
  assert.ok(calls.length > 0 && calls.every((u) => u.includes('openrouter.ai')), calls.join(', '));
});

await t('no key is FREE_MODEL_KEY_MISSING with no network call', async () => {
  let fetched = false;
  const r = await viaReader({ env: {}, fetchImpl: async () => { fetched = true; return reply(200, {}); } });
  assert.equal(r.stop, 'FREE_MODEL_KEY_MISSING', JSON.stringify(r)); assert.equal(fetched, false);
});

await t('an unreadable model plan is MODEL_PLAN_UNREADABLE, nothing generated', async () => {
  resetFreeReader({ plan: true });
  const r = await chatFree(cfg, { messages: msg, env, fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal(r.ok, false); assert.equal(r.stop, 'MODEL_PLAN_UNREADABLE', JSON.stringify(r));
});

await t('a reported cost throws PaidCostError', async () => {
  await assert.rejects(viaReader({ fetchImpl: async () => reply(200, { model: FREE, choices: [{ message: { content: 'hi' } }], usage: { cost: 0.0003 } }) }), PaidCostError);
});

await t('an answer from a model off the plan throws PaidCostError', async () => {
  await assert.rejects(viaReader({ fetchImpl: async () => reply(200, { model: 'openai/gpt-4o-mini', choices: [{ message: { content: 'hi' } }], usage: { cost: 0 } }) }), PaidCostError);
});

await t('a $0 answer from the plan comes back with its lane and model', async () => {
  const r = await viaReader({ fetchImpl: async () => reply(200, { model: FREE, choices: [{ message: { content: 'hi' } }], usage: { cost: 0 } }) });
  assert.equal(r.ok, true); assert.equal(r.lane, 'openrouter_free'); assert.equal(r.model, FREE); assert.equal(r.content, 'hi');
});

await t('a pricing check that cannot be read is FAIL, never free', async () => {
  assert.equal((await checkPlan({ check: async () => { throw new Error('offline'); } })).state, 'FAIL');
  assert.equal((await checkPlan({ check: async () => ({ ok: false, problems: ['test/free-model:free: OpenRouter lists pricing.prompt=0.1, not $0'] }) })).state, 'FAIL');
  assert.equal((await checkPlan({ check: async () => undefined })).state, 'FAIL');
});

await t('--ping asks a marked TEST prompt with a realistic budget (max_tokens 5 is always empty on a reasoning model)', () => {
  assert.ok(PING.max_tokens >= 100, `--ping max_tokens is ${PING.max_tokens}`);
  assert.match(PING.messages[0].content, /^TEST /);
});

await t('CLI offline: --ping is a NAMED STOP line and exit 0 (the lane keeps running), --check exits 1; no model is called', () => {
  const offline = 'data:text/javascript,globalThis.fetch=async()=>{throw new Error("offline")}';
  const run = (flag) => spawnSync(process.execPath, ['--import', offline, 'scripts/lib/free_llm_router.mjs', flag], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, OPENROUTER_API_KEY: 'k' } });
  const ping = run('--ping');
  assert.equal(ping.status, 0, ping.stderr); assert.match(ping.stdout, /^NAMED STOP FREE_MODEL_CHECK: .*no model was called$/m);
  assert.doesNotMatch(ping.stdout, /FREE MODEL ANSWERED/);
  const check = run('--check');
  assert.equal(check.status, 1); assert.match(check.stderr, /::error::NAMED STOP FREE_MODEL_CHECK/);
});

// ---------------------------------------------------- the probes' panel (chatOnce)
await t('the probe panel is the plan\'s $0 OpenRouter list, and the receipt names the plan, not a list', () => {
  assert.deepEqual(ids, [FREE, FREE2]);
  const rc = receipt(cfg);
  assert.equal('free_models' in rc, false); assert.match(rc.models, /chains\.json/);
});

await t('an unreadable plan gives the probes no panel (PolicyError), never a default list', () => {
  assert.throws(() => readPanelSync({ planUrl: 'http://127.0.0.1:9/chains.json', timeoutMs: 15000 }), (e) => e instanceof PolicyError && /MODEL_PLAN_UNREADABLE/.test(e.message));
});

const res = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, json: async () => body });
const answer = (content, finish_reason = 'stop', cost = 0) => res(200, { choices: [{ message: { content }, finish_reason }], usage: { cost } });
const bodyHangs = (init) => ({ ok: true, status: 200, headers: { get: () => null }, json: () => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })))) });
function stubBodies(handler) {
  const bodies = [];
  globalThis.fetch = async (url, init) => { const body = JSON.parse(init.body); bodies.push(body); return handler(body, init, bodies.length); };
  return bodies;
}
const once = (o = {}) => chatOnce(cfg, { model: ids[0], messages: msg, key: 'sk-test', ...o });

await t('pure: a per-model 403/404 is not a credential refusal; 401, 402 and key-shaped messages are', () => {
  const HARNESS = 'This model is only available on agentic harnesses';
  assert.equal(keyRefused(403, HARNESS), false);
  assert.equal(keyRefused(404, 'No endpoints found for this model'), false);
  assert.equal(keyRefused(403, 'model disabled by provider'), false);
  assert.equal(keyRefused(401, 'whatever'), true);
  assert.equal(keyRefused(402, 'Insufficient credits'), true);
  for (const m of ['API key is disabled', 'Invalid API key', 'Key limit exceeded', 'Unauthorized', 'User not found.']) assert.equal(keyRefused(403, m), true, m);
});

await t('chatOnce: a per-model 403 is that model\'s refusal; a 401 is the credential', async () => {
  stubBodies(() => res(403, { error: { message: 'This model is only available on agentic harnesses' } }));
  assert.equal((await once()).credential_refused, false);
  stubBodies(() => res(401, { error: { message: 'No auth credentials found' } }));
  assert.equal((await once()).credential_refused, true);
});

await t('chatOnce: a name off the plan, :online or a plugin is refused before a request; no key sends nothing', async () => {
  const bodies = stubBodies(() => { throw new Error('no request may be sent'); });
  await assert.rejects(once({ model: 'thinkingmachines/inkling:free' }), PaidCallRefused);
  await assert.rejects(once({ model: 'openai/gpt-4o-mini' }), PaidCallRefused);
  await assert.rejects(once({ model: `${ids[0]}:online` }), PaidCallRefused);
  await assert.rejects(once({ plugins: [{ id: 'web' }] }), PaidCallRefused);
  const nokey = await once({ key: '' });
  assert.equal(nokey.ok, false); assert.equal(nokey.credential_refused, true);
  assert.equal(bodies.length, 0);
});

await t('chatOnce: a non-zero reported cost throws CostViolation', async () => {
  stubBodies(() => answer('x', 'stop', 0.0001));
  await assert.rejects(once(), CostViolation);
});

await t('chatOnce: a body read that times out after headers is an error with elapsed ms, never an empty answer', async () => {
  stubBodies((b, init) => bodyHangs(init));
  const r = await once({ timeoutMs: 50 });
  assert.equal(r.ok, false); assert.match(r.error, /^timeout after \d+ ms reading the response body/);
});

await t('chatOnce: a 2xx with an unreadable body is an error, not an empty answer', async () => {
  stubBodies(() => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => { throw new SyntaxError('Unexpected end of JSON input'); } }));
  const r = await once();
  assert.equal(r.ok, false); assert.match(r.error, /^unreadable response body after \d+ ms/);
});

await t('chatOnce: 200 with no choices is no_choices', async () => {
  stubBodies(() => res(200, { usage: { cost: 0 } }));
  const r = await once();
  assert.equal(r.ok, false); assert.equal(r.error, 'no_choices');
});

await t('chatOnce: reasoning is asked low; an empty length-cut answer is retried once with reasoning off on the same model', async () => {
  const bodies = stubBodies((b, init, k) => (k === 1 ? answer('', 'length') : answer('ok')));
  const r = await once();
  assert.equal(r.content, 'ok'); assert.equal(bodies.length, 2);
  assert.equal(bodies[0].reasoning?.effort, 'low'); assert.deepEqual(bodies[1].reasoning, { enabled: false }); assert.equal(bodies[1].model, ids[0]);
  const plain = stubBodies(() => answer('  ', 'stop'));
  assert.equal((await once()).content.trim(), ''); assert.equal(plain.length, 1, 'an empty answer without length is not retried');
});

await t('chatOnce: the reasoning retry keeps the $0 guarantees (plan model, no plugins, a cost throws)', async () => {
  const bodies = stubBodies((b, init, k) => (k === 1 ? answer('', 'length') : answer('ok', 'stop', 0.001)));
  await assert.rejects(once(), CostViolation);
  assert.ok(bodies.every((b) => ids.includes(b.model) && !b.plugins));
});

if (n === 0) { console.error('free_llm_router tests: zero cases ran'); process.exit(1); }
console.log(`free_llm_router: ${n} behaviour pins pass`);
