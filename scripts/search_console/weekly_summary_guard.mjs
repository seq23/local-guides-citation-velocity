#!/usr/bin/env node
/**
 * WHAT SHOULD THIS RUN OF "Search Outcomes Weekly" DO? (rebuilt 2 Dec 2026)
 *
 * Boss OS reads the `spry-weekly-summary` artifact for the Spry Labs weekly email (Wednesday
 * 08:15 Central = 14:15 UTC). On 25 Nov and 2 Dec 2026 GitHub delivered ONE of the workflow's five
 * Wednesday scheduled events each week, 21h40m and 21h18m late, both after the email had gone.
 * Extra crons on one workflow are not retries, so the primary run moved to Tuesday (slack), and
 * every catch-up run asks the question Boss OS actually depends on:
 *
 *   does a spry-weekly-summary artifact created inside THIS ISO week exist?
 *
 * decide() is pure and pinned by scripts/tests/test_weekly_summary_guard.mjs:
 *   workflow_dispatch                                      -> full   (a person wants the figures now)
 *   the primary cron                                       -> full
 *   catch-up, report not on main (or unknown)              -> full
 *   catch-up, report on main, artifact list unknown        -> full   (fails open: unknown != done)
 *   catch-up, report on main, no in-week artifact          -> backfill (read-only, ~1 minute)
 *   catch-up, report on main, in-week artifact present     -> none   (named stop line)
 *
 * CLI (in the workflow's `decide` job):
 *   EVENT, SCHEDULE, PRIMARY_CRON, REPO, GH_TOKEN  ->  mode=, week= on $GITHUB_OUTPUT
 *   node scripts/search_console/weekly_summary_guard.mjs
 */
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const ARTIFACT = 'spry-weekly-summary';

/** ISO 8601 week label of a Date, in UTC: the same string as `date -u +%G-W%V`. */
export function isoWeek(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7; // Mon=1 .. Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - day); // the Thursday of this ISO week names its year
  const year = d.getUTCFullYear();
  const week = Math.ceil(((d - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/**
 * @param {object} a
 * @param {string} a.event           github.event_name
 * @param {string} [a.schedule]      github.event.schedule (the cron that fired)
 * @param {string} a.primaryCron     the workflow's own primary cron
 * @param {string} a.week            current ISO week label
 * @param {boolean|null} a.reportOnMain   null = the read failed
 * @param {string[]|null} a.artifactWeeks ISO weeks of existing summary artifacts; null = read failed
 * @returns {{mode: 'full'|'backfill'|'none', why: string}}
 */
export function decide({ event, schedule, primaryCron, week, reportOnMain, artifactWeeks }) {
  if (!primaryCron) throw new Error('NAMED STOP [NO_PRIMARY_CRON] the workflow must pass its primary cron in');
  if (event !== 'schedule') return { mode: 'full', why: `${event || 'unknown event'}: a person asked for the figures now` };
  if (schedule === primaryCron) return { mode: 'full', why: `primary cron '${primaryCron}'` };
  if (reportOnMain === null) return { mode: 'full', why: `catch-up: could not read whether the ${week} report is on main; unknown is never "done"` };
  if (reportOnMain !== true) return { mode: 'full', why: `catch-up: the ${week} report is missing on main` };
  if (!Array.isArray(artifactWeeks)) return { mode: 'full', why: `catch-up: could not list ${ARTIFACT} artifacts; unknown is never "done"` };
  if (artifactWeeks.includes(week)) {
    return { mode: 'none', why: `NAMED STOP [ALREADY_DELIVERED] the ${week} report is on main and a ${ARTIFACT} artifact from ${week} exists; nothing to repair` };
  }
  return { mode: 'backfill', why: `catch-up: the ${week} report is on main but no ${ARTIFACT} artifact was created in ${week}; rebuilding it from main` };
}

async function gh(path, token) {
  const res = await fetch(`https://api.github.com/${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
  });
  return res;
}

async function reportOnMain(repo, week, token) {
  try {
    const res = await gh(`repos/${repo}/contents/reports/search_outcomes/${week}.json?ref=main`, token);
    if (res.status === 200) return true;
    if (res.status === 404) return false;
    console.log(`report read: HTTP ${res.status}`);
    return null;
  } catch (err) {
    console.log(`report read failed: ${err.message}`);
    return null;
  }
}

async function artifactWeeks(repo, token) {
  try {
    const res = await gh(`repos/${repo}/actions/artifacts?name=${ARTIFACT}&per_page=100`, token);
    if (res.status !== 200) {
      console.log(`artifact list: HTTP ${res.status}`);
      return null;
    }
    const body = await res.json();
    if (!Array.isArray(body.artifacts)) return null;
    return body.artifacts.filter((a) => !a.expired && a.created_at).map((a) => isoWeek(new Date(a.created_at)));
  } catch (err) {
    console.log(`artifact list failed: ${err.message}`);
    return null;
  }
}

async function main() {
  const { EVENT, SCHEDULE, PRIMARY_CRON, REPO, GH_TOKEN, GITHUB_OUTPUT } = process.env;
  if (!REPO || !GH_TOKEN) throw new Error('NAMED STOP [NO_REPO_OR_TOKEN] REPO and GH_TOKEN are required');
  const week = isoWeek(new Date());
  const catchUp = EVENT === 'schedule' && SCHEDULE !== PRIMARY_CRON;
  const onMain = catchUp ? await reportOnMain(REPO, week, GH_TOKEN) : null;
  const weeks = catchUp && onMain === true ? await artifactWeeks(REPO, GH_TOKEN) : null;
  const { mode, why } = decide({ event: EVENT, schedule: SCHEDULE, primaryCron: PRIMARY_CRON, week, reportOnMain: onMain, artifactWeeks: weeks });
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `mode=${mode}\nweek=${week}\n`);
  console.log(`event=${EVENT} schedule='${SCHEDULE || '-'}' week=${week} mode=${mode} - ${why}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
