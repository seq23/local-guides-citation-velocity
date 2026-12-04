// Pins what each run of Search Outcomes Weekly does (scripts/search_console/weekly_summary_guard.mjs).
// No network. Run: node --test scripts/tests/test_weekly_summary_guard.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decide, isoWeek } from '../search_console/weekly_summary_guard.mjs';

const PRIMARY = '8 1 * * 2';
const W = '2026-W49';
const base = { event: 'schedule', schedule: '0 5,15,21 * * 3', primaryCron: PRIMARY, week: W, reportOnMain: true, artifactWeeks: [] };

test('dispatch is always a full run, even with an in-week artifact', () => {
  assert.equal(decide({ ...base, event: 'workflow_dispatch', schedule: undefined, artifactWeeks: [W] }).mode, 'full');
});

test('the primary cron is a full run, even with an in-week artifact', () => {
  assert.equal(decide({ ...base, schedule: PRIMARY, artifactWeeks: [W] }).mode, 'full');
});

test('catch-up with the report missing on main builds it', () => {
  assert.equal(decide({ ...base, reportOnMain: false, artifactWeeks: [W] }).mode, 'full');
});

test('catch-up with the report on main and only a stale artifact backfills', () => {
  assert.equal(decide({ ...base, artifactWeeks: ['2026-W48'] }).mode, 'backfill');
});

test('catch-up with the report on main and no artifact at all backfills', () => {
  assert.equal(decide({ ...base, artifactWeeks: [] }).mode, 'backfill');
});

test('catch-up with the report on main and an in-week artifact does nothing, with a named stop', () => {
  const r = decide({ ...base, artifactWeeks: ['2026-W48', W] });
  assert.equal(r.mode, 'none');
  assert.match(r.why, /NAMED STOP \[ALREADY_DELIVERED\]/);
});

test('fails open: an artifact list that could not be read is never "done"', () => {
  assert.equal(decide({ ...base, artifactWeeks: null }).mode, 'full');
});

test('fails open: a report read that errored is never "done"', () => {
  assert.equal(decide({ ...base, reportOnMain: null, artifactWeeks: [W] }).mode, 'full');
});

test('every catch-up day can repair, not only one cron string', () => {
  for (const schedule of ['0 6,16 * * 2', '0 5,15,21 * * 3', '30 12 * * 0,4-6']) {
    assert.equal(decide({ ...base, schedule }).mode, 'backfill', schedule);
  }
});

test('no primary cron passed in is a named stop, not a silent default', () => {
  assert.throws(() => decide({ ...base, primaryCron: '' }), /NO_PRIMARY_CRON/);
});

test('ISO week boundary: Sunday 29 Nov is W48, Wednesday 2 Dec is W49', () => {
  assert.equal(isoWeek(new Date('2026-11-29T12:30:00Z')), '2026-W48');
  assert.equal(isoWeek(new Date('2026-11-30T00:00:00Z')), '2026-W49');
  assert.equal(isoWeek(new Date('2026-12-02T21:26:00Z')), W);
  // an artifact from Sunday 29 Nov is not in-week on Wednesday 2 Dec
  assert.equal(decide({ ...base, artifactWeeks: [isoWeek(new Date('2026-11-29T12:45:00Z'))] }).mode, 'backfill');
});

test('ISO week labels across a year boundary match `date -u +%G-W%V`', () => {
  assert.equal(isoWeek(new Date('2026-12-31T00:00:00Z')), '2026-W53');
  assert.equal(isoWeek(new Date('2027-01-03T23:59:00Z')), '2026-W53');
  assert.equal(isoWeek(new Date('2027-01-04T00:00:00Z')), '2027-W01');
  assert.equal(isoWeek(new Date('2025-12-29T00:00:00Z')), '2026-W01');
});

test('the workflow passes in a PRIMARY_CRON that is one of its own schedules, scheduled before the Wednesday email', () => {
  const yml = readFileSync(new URL('../../.github/workflows/search-outcomes-weekly.yml', import.meta.url), 'utf8');
  const crons = [...yml.matchAll(/^\s*- cron: "([^"]+)"/gm)].map((m) => m[1]);
  const primary = [...yml.matchAll(/^\s*PRIMARY_CRON: "([^"]+)"/gm)].map((m) => m[1]);
  assert.ok(crons.length > 0, 'no schedules read from the workflow');
  assert.equal(new Set(primary).size, 1, 'exactly one PRIMARY_CRON value');
  assert.ok(crons.includes(primary[0]), `PRIMARY_CRON '${primary[0]}' is not one of the workflow's schedules`);
  // The primary must run on Tuesday (day-of-week 2) so a day of GitHub lateness still lands before Wednesday 14:15 UTC.
  assert.equal(primary[0].split(/\s+/)[4], '2', 'the primary report must be scheduled on Tuesday');
  assert.match(yml, /^\s*actions: read\s*$/m, 'the guard needs actions: read to list artifacts');
});
