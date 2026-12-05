#!/usr/bin/env node
/**
 * The ONLY door to a language model in this repo, and it opens on $0 lanes only.
 *
 * Owner policy, 11 Oct 2026, verbatim: "nothing should be paid ... cut the probes
 * and make them free." Which models run is the model plan (boss-os
 * src/shared/models/chains.json, her yes 4 Dec 2026), read by the shared free reader
 * (search-loop/free-reader): kind 4 (public_bulk), its $0 lanes only, first to last.
 * This file lists no models of its own, and refuses to load if config/llm_routing.json
 * carries a model list again.
 *
 * What this enforces, read from config/llm_routing.json:
 *   - policy.max_cost_usd is 0, paid_fallback false, web_plugin_allowed false.
 *     Anything else and the router refuses to load.
 *   - chatFree asks the shared reader. No free lane answers -> the reader's named
 *     stop (NO_FREE_MODEL, FREE_MODEL_KEY_MISSING, MODEL_PLAN_UNREADABLE ...) and
 *     nothing is generated. A non-zero reported cost, or an answer from a model off
 *     the plan, throws PaidCostError and the run fails loudly.
 *   - The dispatch-only probes (scripts/llm_citation_probe.mjs,
 *     scripts/queries/probe_query_class_occupancy.mjs) measure how each $0 OpenRouter
 *     model answers, so they ask models by name through chatOnce. Those names are the
 *     plan's models.openrouter_free (freeModelIds); a name off the plan, a web plugin
 *     or an :online suffix is refused before a request exists, and a non-zero cost
 *     throws CostViolation.
 *
 * CLI:
 *   node scripts/lib/free_llm_router.mjs --receipt   policy receipt, no network
 *   node scripts/lib/free_llm_router.mjs --check     keyless: the plan reads and kind 4's OpenRouter models are still $0
 *   node scripts/lib/free_llm_router.mjs --ping      key identity (label/limit/usage, never the key), the check, then one marked TEST read;
 *                                                    every stop (check failed, no key, no free model) is a NAMED STOP line, exit 0;
 *                                                    only a reported cost or an off-plan model exits 1
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freeRead, checkFree, PaidCostError, PLAN_URL } from 'search-loop/free-reader';

export { PaidCostError, PLAN_URL };
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ROUTING_REL = 'config/llm_routing.json';
export const PLAN_KIND = 4;
export const KEY_REFUSED_STOP = 'OpenRouter key disabled or invalid; free routing needs an enabled key with a $0 limit';
export const NO_KEY_STOP = 'OPENROUTER_API_KEY is not set; free routing needs an enabled key with a $0 limit';

export class PolicyError extends Error { constructor(m) { super(m); this.name = 'PolicyError'; } }
export class PaidCallRefused extends Error { constructor(m) { super(m); this.name = 'PaidCallRefused'; } }
export class CostViolation extends Error { constructor(m) { super(m); this.name = 'CostViolation'; } }

/** Every reason the routing config is not a $0-only policy. Empty means it is. */
export function policyErrors(cfg) {
  const e = [];
  if (!cfg || typeof cfg !== 'object') return [`${ROUTING_REL} is not a JSON object`];
  const p = cfg.policy || {};
  if (p.max_cost_usd !== 0) e.push(`${ROUTING_REL} policy.max_cost_usd is ${JSON.stringify(p.max_cost_usd)}; owner policy is a hard 0`);
  if (p.paid_fallback !== false) e.push(`${ROUTING_REL} policy.paid_fallback must be false`);
  if (p.web_plugin_allowed !== false) e.push(`${ROUTING_REL} policy.web_plugin_allowed must be false (the web plugin bills per request)`);
  if ('models' in cfg) e.push(`${ROUTING_REL} lists models: the model plan (boss-os chains.json) is the only model list; remove "models"`);
  return e;
}

export function loadRouting(root = process.cwd()) {
  const abs = path.join(root, ROUTING_REL);
  if (!fs.existsSync(abs)) throw new PolicyError(`${ROUTING_REL} is missing; no model may be called without the routing policy`);
  const cfg = JSON.parse(fs.readFileSync(abs, 'utf8'));
  const bad = policyErrors(cfg);
  if (bad.length) throw new PolicyError(bad.join('; '));
  return cfg;
}

// The probes' panel: the plan's $0 OpenRouter models, read once per config. The probes
// call this synchronously, so the plan is read in a child node through the shared
// reader's own loadPlan (nothing hand-built). An unreadable plan is a PolicyError:
// no panel, no call, never a default list.
const PANEL = Symbol('plan models.openrouter_free');
export function withPlan(cfg, plan) { cfg[PANEL] = [...(plan?.models?.openrouter_free || [])]; return cfg; }
export function readPanelSync({ planUrl = PLAN_URL, timeoutMs = 30000 } = {}) {
  const js = "import { loadPlan } from 'search-loop/free-reader'; const p = await loadPlan({ url: process.argv[1] }); process.stdout.write(JSON.stringify(p.models.openrouter_free));";
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', js, planUrl], { cwd: ROOT, encoding: 'utf8', timeout: timeoutMs });
  let ids = null;
  try { ids = JSON.parse(r.stdout || 'null'); } catch { ids = null; }
  if (r.status !== 0 || !Array.isArray(ids) || !ids.length) throw new PolicyError(`MODEL_PLAN_UNREADABLE: the probe panel could not be read from ${planUrl} (${String(r.stderr || r.error?.message || `exit ${r.status}`).trim().split('\n').pop().slice(0, 160)}); no model is called`);
  return ids;
}
export function freeModelIds(cfg) {
  if (!cfg[PANEL]) cfg[PANEL] = readPanelSync();
  return cfg[PANEL];
}

export function receipt(cfg, extra = {}) {
  return {
    router: 'scripts/lib/free_llm_router.mjs',
    policy: { max_cost_usd: cfg.policy.max_cost_usd, paid_fallback: cfg.policy.paid_fallback, web_plugin_allowed: cfg.policy.web_plugin_allowed, probes_scheduled: cfg.policy.probes_scheduled },
    models: `model plan kind ${PLAN_KIND} (${PLAN_URL})`,
    ...extra,
  };
}

/** Refuse anything that would bill, before a request exists. */
export function assertFreeRequest(cfg, { model, plugins } = {}) {
  if (plugins && plugins.length) throw new PaidCallRefused(`web/plugin calls bill per request; refused by ${ROUTING_REL} (max_cost_usd 0)`);
  if (!model || String(model).endsWith(':online')) throw new PaidCallRefused(`model "${model}" is a billed :online/grounded call; refused (max_cost_usd 0)`);
  if (!freeModelIds(cfg).includes(model)) throw new PaidCallRefused(`model "${model}" is not in the model plan's $0 OpenRouter list; refused (max_cost_usd 0)`);
}

/**
 * The plan's kind 4, $0 lanes only, through the shared reader. Returns
 * { ok:true, model, lane, kind, content, attempts } or { ok:false, stop, reason, attempts }
 * with the reader's named stop. Throws PaidCostError on any reported cost or an
 * answer from a model off the plan.
 */
export async function chatFree(cfg, { messages, max_tokens = 400, temperature = 0, env = process.env, fetchImpl = globalThis.fetch, plan, read = freeRead } = {}) {
  const bad = policyErrors(cfg);
  if (bad.length) throw new PolicyError(bad.join('; '));
  if (!Array.isArray(messages) || !messages.length) throw new Error('chatFree: messages are required');
  const r = await read({ kind: PLAN_KIND, messages, maxTokens: max_tokens, temperature, env, fetchImpl, plan });
  if (!r?.ok) return { ok: false, stop: r?.stop || 'NO_FREE_MODEL', reason: r?.reason || 'the free reader returned no answer; nothing was generated', attempts: r?.attempts || [] };
  return { ok: true, model: r.model, lane: r.lane, kind: r.kind, content: r.text, attempts: r.attempts };
}

/**
 * Keyless: the plan reads, kind 4 is known, and every OpenRouter model it runs is
 * still listed at $0. A model that now costs money, or a plan or price list that
 * cannot be read, is FAIL; nothing here ever counts as free by default.
 */
export async function checkPlan({ fetchImpl = globalThis.fetch, check = checkFree } = {}) {
  let r;
  try { r = await check({ kind: PLAN_KIND, fetchImpl }); } catch (err) { return { state: 'FAIL', problems: [String(err?.message || err)], notes: [] }; }
  return { state: r?.ok ? 'OK' : 'FAIL', problems: r?.problems || ['checkFree returned nothing'], notes: r?.notes || [], receipt: r?.receipt };
}

// Reasoning models spend completion tokens on a hidden trace; ask for little of it,
// and switch it off for the one retry of an empty, length-cut answer.
export const REASONING_FIRST = Object.freeze({ effort: 'low', exclude: true });
export const REASONING_OFF = Object.freeze({ enabled: false });
export const NO_CHOICES = 'no_choices';

/**
 * fetch + JSON body inside ONE timeout. OpenRouter sends headers early on a slow
 * answer, so the abort often lands while the body downloads: that is a timeout
 * (thrown, with elapsed ms), never an empty answer. A 2xx whose body cannot be
 * read is thrown too; a non-2xx with an unreadable body keeps its status.
 */
async function fetchJson(url, init, timeoutMs) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    let res;
    try { res = await fetch(url, { ...init, signal: ctrl.signal }); } catch (e) {
      if (ctrl.signal.aborted || e?.name === 'AbortError') throw new Error(`timeout after ${Date.now() - t0} ms waiting for headers (limit ${timeoutMs} ms)`);
      throw new Error(`request failed after ${Date.now() - t0} ms: ${String(e?.message || e)}`);
    }
    let data;
    try { data = await res.json(); } catch (e) {
      const ms = Date.now() - t0;
      if (ctrl.signal.aborted || e?.name === 'AbortError' || /abort|timeout/i.test(String(e?.message))) throw new Error(`timeout after ${ms} ms reading the response body (HTTP ${res.status} headers arrived; limit ${timeoutMs} ms)`);
      if (res.ok) throw new Error(`unreadable response body after ${ms} ms (HTTP ${res.status}): ${String(e?.message || e)}`);
      data = {};
    }
    return { res, data, elapsed_ms: Date.now() - t0 };
  } finally { clearTimeout(t); }
}

/** Retry-After (seconds or HTTP date), OpenRouter's error metadata, or X-RateLimit-Reset (epoch ms). */
export function retryAfterMs(res, data) {
  const h = (n) => (typeof res?.headers?.get === 'function' ? res.headers.get(n) : null);
  const meta = data?.error?.metadata?.headers || {};
  const ra = h('retry-after') ?? meta['Retry-After'] ?? meta['retry-after'] ?? null;
  if (ra !== null && ra !== undefined && String(ra).trim() !== '') {
    const secs = Number(ra);
    if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
    const at = Date.parse(String(ra));
    if (Number.isFinite(at)) return Math.max(0, at - Date.now());
  }
  const reset = Number(h('x-ratelimit-reset') ?? meta['X-RateLimit-Reset'] ?? NaN);
  if (Number.isFinite(reset) && reset > 0) return Math.max(0, reset - Date.now());
  return null;
}

// Credential-shaped message: about the KEY, never a model ("model disabled" is per model).
const KEY_MESSAGE = /\bkey\b[^.]*\b(disabled|invalid|limit)|\b(disabled|invalid)\b[^.]*\bkey\b|no auth|user not found|unauthori[sz]ed/i;
/** True only when the CREDENTIAL is refused. 403/404 alone are per-model (see header). */
export const keyRefused = (status, msg) => status === 401 || status === 402 || KEY_MESSAGE.test(String(msg || ''));

/**
 * One call to one listed $0 model. Returns { ok, model, content, data, cost,
 * finish_reason } or { ok:false, error, credential_refused }. ok:true may carry
 * empty content (finish_reason says why); the probe never counts that as an answer.
 * An empty answer cut off by length (a reasoning trace that ate max_tokens) is
 * retried once on the same model with reasoning off. Throws PaidCallRefused
 * before sending anything billable and CostViolation on a non-zero cost.
 */
export async function chatOnce(cfg, { model, messages, max_tokens = 400, temperature = 0, key = process.env.OPENROUTER_API_KEY || '', timeoutMs = 30000, plugins, reasoning = REASONING_FIRST } = {}) {
  assertFreeRequest(cfg, { model, plugins });
  if (!key) return { ok: false, model, error: NO_KEY_STOP, credential_refused: true };
  const once = async (reasoningOpt) => {
    let res; let data; let elapsed;
    try {
      ({ res, data, elapsed_ms: elapsed } = await fetchJson(cfg.endpoint || 'https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, messages, max_tokens, temperature, reasoning: reasoningOpt, usage: { include: true } }),
      }, timeoutMs));
    } catch (e) {
      return { ok: false, model, error: String(e?.message || e).slice(0, 160), credential_refused: false };
    }
    const errMsg = data?.error?.message;
    if (!res.ok || errMsg) {
      return { ok: false, model, status: res.status, error: errMsg || `HTTP ${res.status}`, credential_refused: keyRefused(res.status, errMsg), retry_after_ms: res.status === 429 ? retryAfterMs(res, data) : null };
    }
    const cost = data?.usage?.cost;
    if (cost !== undefined && cost !== null && Number(cost) !== 0) {
      throw new CostViolation(`OpenRouter reported cost ${cost} USD for ${model} (generation ${data?.id || 'unknown'}). max_cost_usd is 0: failing the run.`);
    }
    const choices = Array.isArray(data?.choices) ? data.choices : [];
    if (!choices.length) return { ok: false, model, status: res.status, error: NO_CHOICES, credential_refused: false, elapsed_ms: elapsed };
    const msg = choices[0]?.message || {};
    const content = typeof msg.content === 'string' ? msg.content : '';
    const reasoningChars = typeof msg.reasoning === 'string' ? msg.reasoning.length : 0;
    return { ok: true, model, content, finish_reason: choices[0]?.finish_reason ?? null, reasoning_chars: reasoningChars, reasoning: reasoningOpt === REASONING_OFF ? 'off' : 'low', elapsed_ms: elapsed, data, cost: cost ?? null, cost_reported: cost !== undefined && cost !== null };
  };
  const r = await once(reasoning);
  if (r.ok && !r.content.trim() && reasoning !== REASONING_OFF && (r.finish_reason === 'length' || r.reasoning_chars > 0)) {
    const r2 = await once(REASONING_OFF);
    return { ...r2, first_try: { finish_reason: r.finish_reason, reasoning_chars: r.reasoning_chars } };
  }
  return r;
}

/**
 * Which key is this? GET /api/v1/auth/key with the repo secret, returning ONLY
 * label, limit, usage, is_free_tier, limit_remaining - never the key itself. Part
 * of every --ping receipt (key_label) so a report can show which key each repo uses.
 */
export async function keyInfo(key = process.env.OPENROUTER_API_KEY || '') {
  if (!key) return { error: 'no key' };
  try {
    const { res, data } = await fetchJson('https://openrouter.ai/api/v1/auth/key', { headers: { authorization: `Bearer ${key}` } }, 15000);
    if (!res.ok) return { status: res.status, error: `HTTP ${res.status}${data?.error?.message ? ` ${data.error.message}` : ''}`.slice(0, 160) };
    const d = data?.data || {};
    return { key_label: d.label ?? null, limit: d.limit ?? null, usage: d.usage ?? null, is_free_tier: d.is_free_tier ?? null, limit_remaining: d.limit_remaining ?? null };
  } catch (e) {
    return { error: String(e?.message || e).slice(0, 160) };
  }
}

// One marked TEST read with a realistic budget (a reasoning model given 5 tokens
// always answers empty).
export const PING = Object.freeze({ messages: [{ role: 'user', content: 'TEST router health ping (an automated check, not a real request). Reply with the single word: ok' }], max_tokens: 200 });

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const argv = process.argv.slice(2);
  const known = ['--receipt', '--check', '--ping'];
  if (argv.some((a) => !known.includes(a))) { console.error(`usage: free_llm_router.mjs [--receipt | --check | --ping] (the model list is the model plan; --refresh is gone)`); process.exit(2); }
  const cfg = loadRouting(ROOT);
  if (!argv.includes('--check') && !argv.includes('--ping')) { console.log(`LLM ROUTER RECEIPT ${JSON.stringify(receipt(cfg))}`); process.exit(0); }
  const key = argv.includes('--ping') ? await keyInfo() : undefined;
  if (key) console.log(`LLM ROUTER KEY ${JSON.stringify(key)}`);
  const plan = await checkPlan();
  for (const n of plan.notes) console.log(`note: ${n}`);
  if (plan.state !== 'OK') {
    // --check fails red. --ping is a receipt step inside scheduled lanes that must
    // keep running: it refuses the read (no model is called) and stays a NAMED STOP
    // line, as a missing key always was.
    const line = `NAMED STOP FREE_MODEL_CHECK: ${plan.problems.join('; ')}; no model was called`;
    console.log(`LLM ROUTER RECEIPT ${JSON.stringify(receipt(cfg, { check: plan, key, outcome: line }))}`);
    if (argv.includes('--ping')) { console.log(line); console.log(`::warning::${line}`); process.exit(0); }
    console.error(`::error::${line}`);
    process.exit(1);
  }
  if (!argv.includes('--ping')) { console.log(`LLM ROUTER RECEIPT ${JSON.stringify(receipt(cfg, { check: plan }))}`); console.log(`model plan kind ${PLAN_KIND} reads; its OpenRouter models are $0`); process.exit(0); }
  let r;
  try { r = await chatFree(cfg, PING); } catch (err) {
    console.log(`LLM ROUTER RECEIPT ${JSON.stringify(receipt(cfg, { check: plan, key, outcome: `FAIL ${err.code || err.name}` }))}`);
    console.error(`::error::${err.message}`);
    process.exit(1);
  }
  // A missing or refused key stays a NAMED STOP line and the lane stays green (as
  // before); only a reported cost or an off-plan model (thrown above) fails it.
  const outcome = r.ok ? `FREE MODEL ANSWERED: ${r.lane} ${r.model} (cost $0)` : `NAMED STOP ${r.stop}: ${r.reason}`;
  console.log(`LLM ROUTER RECEIPT ${JSON.stringify(receipt(cfg, { check: plan, key, outcome, attempts: r.attempts }))}`);
  console.log(outcome);
  if (!r.ok) console.log(`::warning::${outcome}`);
  process.exit(0);
}
