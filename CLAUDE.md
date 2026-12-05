# local-guides-citation-velocity — rules for anyone working in this repo

This is the velocity and umbrella property for The Industry Guides
(theindustryguides.com). The canonical guides live in `local-guides-generator`;
this repo carries the vertical hubs, the insight pieces and the atlas that route
readers to them.

`AGENTS.md` is the long operating manual: read it before changing the build, the
validation registry or the release lanes. This file holds the rules that code
reads. Operational gotchas (release lane re-authoring, validator cull, repro recipes)
are in [`docs/OPERATIONS.md`](docs/OPERATIONS.md).

## Company brain

Read `~/Brains/spry.md` before any work (business facts, priorities, voice, settled decisions). New business facts go to the brain via Boss OS, not into this repo or memory. Repo how-tos stay in `docs/`.

## Nothing paid

Owner policy, 11 October 2026: **nothing paid.** No model call, probe, search API
or enrichment in this repo may cost money.

- Every model call goes through `scripts/lib/free_llm_router.mjs`. Which models
  run is the model plan (boss-os `src/shared/models/chains.json`), read by the
  shared reader `search-loop/free-reader`, kind 4, $0 lanes only.
  `config/llm_routing.json` holds the policy (`policy.max_cost_usd: 0`,
  `paid_fallback: false`, `web_plugin_allowed: false`) and no model list: the
  router refuses to load if one comes back.
- The paid probes are off every schedule. They are dispatch-only, behind a
  `confirm_paid` boolean input that defaults to false; without it the workflow
  prints a NAMED STOP and nothing runs.
- No script outside the router may call a model endpoint, and no SerpAPI,
  Semrush, Ahrefs or Apify call is made from this repo.

What was paid before, what replaced it and what it now costs is written out in
[`docs/cost/zero-paid-llm.md`](docs/cost/zero-paid-llm.md).

**A test reads this section.** `scripts/lib/zero_paid_llm_check.js` (registered as
`zero_paid_llm` in `data/seo/site_hygiene_registry.json`, run by the
`site-hygiene` blocker on every validation) fails if this file loses the
"nothing paid" line or its pointer to `docs/cost/zero-paid-llm.md`, if the doc
goes missing, or if the routing config, the scheduled workflows or the probe
gates drift from the policy above. It replays hostile fixtures every run, so the
rule cannot pass by being absent.

## The merge gate

`.github/workflows/validate-repo.yml` is the merge gate and it stays under five
minutes (Search Readiness h5). It runs the `release` profile as `SHARD_COUNT`
(two) balanced shards, and shard 0 then waits for every shard's evidence
(`scripts/ci/wait_for_shard_evidence.js`, fail-closed) and merges in place,
proving every validator was assigned exactly once and passed.

**No gate job `needs:` another.** Wall clock is runner queueing, not work: every
job must win a hosted runner from the account's shared pool, and a dependent job
wins one only after the jobs it waits on finish, so its queue lands on the
critical path. On 22 Nov 2026 the old four shards plus a separate aggregate did
~4 minutes of work in 14 and 17 minutes, the aggregate queueing 2.5 and 4 of
them; the profile's one 75-second validator sits alone on shard 0 at any count,
so four shards were no faster than two. `workflow-contract-registry` fails a
`needs:` in the gate. Shard weights come from measured durations in
`_validation_registry.json` (`estimated_runtime_seconds`); refresh them with
`npm run ci:refresh-shard-weights -- <run-id>` after a run whose timings moved,
or the balancer packs one shard twice as heavy as the rest.

**Nothing the gate can do once is done five times.** The build and the daily
citation preview were each run in every one of the `SHARD_COUNT`+1 jobs, and both
sat on the critical path twice over - the slowest shard, then the aggregate that
waits on it. The preview now runs on shard 1 only (it is still exercised on every
PR, just not five times), and the build is cached per commit as below. A measured
6.2-minute gate came down to about three and a half; `ci:refresh-shard-weights`
keeps the shards even underneath that.

**The gate builds the site once per commit, not once per job.** The release lane's
`site-build` stage runs `npm run build:cached`
([`scripts/lib/build_cache.js`](scripts/lib/build_cache.js)) into a store outside
the checkout, shard 1 saves that store for later runs, and shard 0's merge, after
it resets to the clean checkout, reuses the entry its own build wrote instead of
regenerating all ~2,400 pages a second time in series. Two rules hold this up, and a test reads each:

- Nothing wall-clock-stamped may enter the cache's hashed input surface. The gate
  runs `release:daily-citation-intelligence:preview` in every job first, and that
  rewrites `data/signals/**` with a real `generated_at`, so those paths are in
  `INPUT_EXCLUDE_PREFIXES`. Hash a generated ledger as input and every job gets a
  different key for the same commit, which is a cache that can never hit.
- Two guards, because the gate depends on the cache and the heavy one cannot run
  inside the lane. On the gate: the wrapper itself refuses a store inside the
  checkout and an entry it cannot read back complete, and the `build_result_cache`
  block of `data/seo/site_hygiene_registry.json` — read by the `site-hygiene`
  blocker through [`scripts/lib/build_cache_contract_check.js`](scripts/lib/build_cache_contract_check.js),
  hostile fixtures replayed every run — pins that the lane still builds through
  the wrapper, that both refusals are still there, and that the gate still points
  the store off the checkout. Folded in there rather than registered as its own
  blocker because the release profile is capped at 40 on purpose: every blocker is
  a way for main to go red. `build-result-cache-integrity`, the byte-identity
  proof, stays `audit`-only: the lane runs four stages after site-build that write
  into `data/`, part of the hashed input surface, so inside the lane it looks for
  an entry under a hash no build ever used.

- The store never lives in the checkout under CI. The gate sets
  `BUILD_CACHE_DIR=/tmp/velocity-build-cache`, because a cache entry holds a copy
  of the rendered tree and `search-quality-basics` read those copies as duplicate
  indexable content. Gitignoring a directory does not hide it from a filesystem
  walker.
