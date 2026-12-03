#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
// The evidence lane's write surface is derived from the registry's repair_writes,
// so declaring it here cannot drift from what the lane can actually commit.
const { committablePatterns } = require('../selfheal/lane_commit_contract.js');
const workflowDir = path.join(ROOT, '.github/workflows');
const lanes = {
  'validate-repo.yml': { lane: 'validate', status: 'replace', reason: 'Canonical validation lane replacing validate.yml.', command: 'npm run release:ci-validate', mutations: [] },
  'velocity-content-release.yml': { lane: 'content-release', status: 'replace', reason: 'Canonical manual controlled content-release lane; release_batch.yml merged here.', command: 'npm run release:velocity-intake', mutations: ['content/_live/**', 'data/report_fixes/**', 'artifacts/validation/**', 'reports/**', 'llms*.txt', 'sitemap*.xml'] },
  'daily-citation-intelligence.yml': { lane: 'signal-intelligence', status: 'add', reason: 'Daily traffic-qualified citation intelligence shadow/proof lane.', command: 'npm run release:daily-citation-intelligence', mutations: ['data/signals/**', 'artifacts/validation/**', 'reports/**'] },
  'velocity-full-rebuild.yml': { lane: 'full-rebuild', status: 'replace', reason: 'Canonical full rebuild lane replacing velocity_full_rebuild.yml.', command: 'npm run release:self-healing', mutations: ['content/_live/**', 'artifacts/validation/**', 'reports/**', 'llms*.txt', 'sitemap*.xml'] },
  'deploy-distribution.yml': { lane: 'deploy', status: 'modify', reason: 'Deploy lane consumes exact validated artifact and does not perform release mutation.', command: 'node scripts/prepare_distribution_from_attestation.js', mutations: ['.build/**', 'reports/indexnow-*.json'] },
  'search-intelligence-loop.yml': { lane: 'search-intelligence', status: 'add', reason: 'Scheduled read/diagnose/retest Search Intelligence lane with no independent publication authority.', command: 'npm run search:intelligence:closed-loop', mutations: ['data/search_intelligence/**', 'artifacts/validation/**'] },
  'ci-health-recovery.yml': { lane: 'ci-health', status: 'add', reason: 'Exact-SHA CI red/recovery observation and governed issue alert lane.', command: 'node scripts/search_intelligence/ci_health_alert.js', mutations: ['data/search_intelligence/automation_health.json'] },
  // Both of these commit to main and neither was listed, so they fell through to
  // the manual-maintenance default with mutations: []. The governance check in
  // validate_workflow_runtime_mutations.js iterates allowed_runtime_mutations, so
  // for the repo's only permitted scheduled committer it examined nothing at all
  // and passed. Declaring the real write surface is what makes that check reach
  // the workflows that actually write.
  'query-evidence-refresh.yml': { lane: 'query-evidence', status: 'add', reason: 'Scheduled Search Console evidence refresh; the single allowed scheduled committer, whose commit surface is derived from the registry repair_writes.', command: 'npm run queries:join-release', mutations: committablePatterns(ROOT) },
  'gsc-portfolio-report.yml': { lane: 'measurement', status: 'add', reason: 'Dispatch-only Search Console portfolio tooling (report, sitemaps submit, URL-inspection coverage); uploads an artifact and commits nothing to the repo.', command: 'python3 scripts/search_console/gsc_portfolio_report.py', mutations: [] },
  'search-outcomes-weekly.yml': { lane: 'measurement', status: 'add', reason: 'Weekly (Tue 01:08 UTC primary; Tue/Wed/Thu-Sun catch-up builds a missing report or backfills the summary from main when no spry-weekly-summary artifact exists for the ISO week) portfolio search-outcome report: GSC week-over-week, committed coverage/strengthening/consolidation files, measured-URL 404s; then free query discovery from measured seeds ($0, no model calls); uploads the spry-weekly-summary artifact Boss OS reads for the Spry Labs weekly email (no email from here), then commits the report pair and data/discovery/<week>/ and syncs RED issues.', command: 'python3 scripts/search_console/search_outcomes_weekly.py', mutations: ['reports/search_outcomes/*.md', 'reports/search_outcomes/*.json', 'data/discovery/*/*.json', 'data/discovery/measured_targets_snapshot.json'] },
  'query-class-occupancy-probe.yml': { lane: 'measurement', status: 'add', reason: 'Dispatch-only citation occupancy probe that commits its measurement rather than uploading it.', command: 'node scripts/queries/probe_query_class_occupancy.mjs', mutations: ['data/signals/query_class_occupancy.json', 'data/authority_scale/query_atlas.json', 'data/queries/measured_demand_candidates.json', 'artifacts/validation/*.json'] }
};
const retired = [
  { path: '.github/workflows/validate.yml', action: 'REPLACE', replacement: '.github/workflows/validate-repo.yml' },
  { path: '.github/workflows/velocity_content_release.yml', action: 'REPLACE', replacement: '.github/workflows/velocity-content-release.yml' },
  { path: '.github/workflows/release_batch.yml', action: 'DELETE', replacement: '.github/workflows/velocity-content-release.yml' },
  { path: '.github/workflows/velocity_full_rebuild.yml', action: 'REPLACE', replacement: '.github/workflows/velocity-full-rebuild.yml' },
  { path: '.github/workflows/postdeploy_public_audit.yml', action: 'REPLACE', replacement: '.github/workflows/postdeploy-public-audit.yml' },
  // Removed 2026-08-29 by owner decision. The deployed click audit is gone; the
  // same runner still backs the local browser proof via release:prepush:local.
  { path: '.github/workflows/postdeploy-public-audit.yml', action: 'DELETE', replacement: 'npm run release:prepush:local' }
];
function trigger(text) {
  const out = [];
  if (/schedule:/.test(text)) out.push('schedule');
  if (/workflow_dispatch:/.test(text)) out.push('workflow_dispatch');
  if (/push:/.test(text)) out.push('push');
  if (/pull_request:/.test(text)) out.push('pull_request');
  if (/workflow_run:/.test(text)) out.push('workflow_run');
  if (/repository_dispatch:/.test(text)) out.push('repository_dispatch');
  return out;
}
function requiredArtifacts(name, text) {
  const out = [];
  const matches = text.match(/path:\s*\|([\s\S]*?)(?:\n\s*-[\s\w]|\n\w|$)/g) || [];
  for (const block of matches) out.push(...block.split('\n').slice(1).map((line) => line.trim()).filter(Boolean));
  if (!out.length && /upload-artifact/.test(text)) out.push('artifact path declared inline or by action');
  return out;
}
const workflows = fs.readdirSync(workflowDir).filter((f) => /\.ya?ml$/.test(f)).sort().map((name) => {
  const rel = `.github/workflows/${name}`;
  const text = fs.readFileSync(path.join(workflowDir, name), 'utf8');
  const meta = lanes[name] || { lane: 'manual-maintenance', status: 'keep', reason: 'Non-canonical workflow requires review.', command: 'unknown', mutations: [] };
  return {
    path: rel,
    name: (text.match(/^name:\s*(.+)$/m) || [null, name])[1].replace(/^['"]|['"]$/g, ''),
    trigger: trigger(text),
    primary_command: meta.command,
    repo_lane: meta.lane,
    current_status: meta.status,
    reason: meta.reason,
    allowed_runtime_mutations: meta.mutations,
    forbidden_runtime_mutations: ['.github/**', 'package.json', 'package-lock.json', 'scripts/**', 'docs/**', '_repo*.json', '_validation_registry.json', '_repo_validation_matrix.json', '_citation_intelligence_contract.json', '_content_release_contract.json', 'data/strategy/**'],
    required_artifacts: requiredArtifacts(name, text),
    validation_owner: ['daily-citation-intelligence.yml','search-intelligence-loop.yml'].includes(name) ? 'citation/search-intelligence validators' : 'validation registry and workflow topology validators'
  };
});
const inventory = { schema_version: '1.4', repo: 'local-guides-citation-velocity', generated_at: new Date().toISOString(), workflow_count: workflows.length, workflows, retired_or_replaced_workflows: retired, canonical_lanes: ['validate','build','content-release','signal-intelligence','search-intelligence','ci-health','deploy','full-rebuild','query-evidence','measurement','manual-maintenance','retired'] };
fs.mkdirSync(path.join(ROOT, 'artifacts/validation'), { recursive: true });
fs.mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'artifacts/validation/workflow-yaml-inventory.json'), JSON.stringify(inventory, null, 2) + '\n');
const rows = workflows.map((w) => `| ${w.path} | ${w.name} | ${w.trigger.join(', ')} | ${w.repo_lane} | ${w.current_status.toUpperCase()} | ${w.primary_command} | ${w.reason} |`).join('\n');
const retiredRows = retired.map((r) => `| ${r.path} | ${r.action} | ${r.replacement} |`).join('\n');
fs.writeFileSync(path.join(ROOT, 'reports/workflow-yaml-inventory.md'), `# Workflow YAML Inventory\n\nGenerated: ${inventory.generated_at}\n\n| Path | Name | Trigger | Lane | Status | Primary command | Reason |\n|---|---|---|---|---|---|---|\n${rows}\n\n## Retired or replaced workflows\n\n| Path | Action | Replacement |\n|---|---|---|\n${retiredRows}\n`);
console.log(`workflow inventory: ${workflows.length} current workflows`);
