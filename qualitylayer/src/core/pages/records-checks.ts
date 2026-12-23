// Project checks and security scans lane builders for Verify's step records.

import type { Ctx } from "../../ctx.ts"
import { failureWords } from "../check-failures.ts"
import type { CheckProgress } from "../check-progress.ts"
import { type CheckRecord, latestRuns } from "../checks.ts"
import { clip, didNotRun, scansNotRun } from "../code-quality/scanners/not-run.ts"
import type { TaskScans } from "../code-quality/scanners/task-scans.ts"
import { buildRevision } from "../gate/revision.ts"
import { excusedChecks, type RedStanding } from "../red-checks.ts"
import type { Task } from "../task/store.ts"
import { type LaneRow, laneResult } from "./lanes.ts"
import { plural } from "./records-format.ts"

type Standing = ReadonlyMap<CheckRecord, RedStanding>

const CHECKS_BASE = { id: "checks" as const, who: "QualityLayer itself · no agent" }

function failedChecksLane(total: number, ours: readonly (RedStanding | undefined)[]): LaneRow {
  const news = ours.flatMap((found) => (found?.state === "new_failures" ? found.names : []))
  const shared = ours.reduce(
    (n, found) => n + (found?.state === "new_failures" ? found.known : 0),
    0,
  )
  const unnamed = ours.filter((found) => found?.state !== "new_failures").length
  const facts = [
    ...(news.length > 0 ? [failureWords(news)] : []),
    ...(unnamed > 0 || news.length === 0
      ? [`${unnamed || ours.length} of ${plural(total, "check")}`]
      : []),
    ...(shared > 0 ? [`${shared} red before this change`] : []),
  ]
  return { ...CHECKS_BASE, state: "fail", result: laneResult("fail", facts) }
}

function passedChecksLane(
  rows: readonly CheckRecord[],
  failed: readonly CheckRecord[],
  standing: Standing,
): LaneRow {
  // A red check that is not the task's to fix still shows red: on the base, or kept by the person.
  const onBase = failed.filter((r) => standing.get(r)?.state === "on_base").length
  const kept = failed.filter((r) => standing.get(r)?.state === "kept").length
  const reused = rows.filter((r) => r.reused === true).length
  return {
    ...CHECKS_BASE,
    state: "done",
    result: laneResult("done", [
      ...(onBase > 0 ? [`${onBase} red before this change`] : []),
      ...(kept > 0 ? [`${kept} kept red by you`] : []),
      plural(rows.length, "check"),
      ...(reused > 0 ? [`${reused} reused`] : []),
    ]),
  }
}

/**
 * The project checks lane once no check runs: the latest `check all` run, done or failed. Shared by
 * the refresh that writes the lanes and the read that serves a finished task, so a record written
 * before a later run passed never shows a stale red row.
 */
export function settledChecksLane(
  records: readonly CheckRecord[],
  standing: Standing = new Map(),
): LaneRow {
  const rows = latestRuns(records.filter((r) => r.scope === "all"))
  if (rows.length === 0) return { ...CHECKS_BASE, state: "waiting", result: "" }
  const failed = rows.filter((r) => !(r.ran && r.exit === 0 && r.notRun === undefined))
  // A check that is partly red on the base shows only what is new; the rest counts as red on the base.
  const ours = failed.flatMap((r) => {
    const found = standing.get(r)
    return found?.state === "on_base" || found?.state === "kept" ? [] : [found]
  })
  return ours.length > 0
    ? failedChecksLane(rows.length, ours)
    : passedChecksLane(rows, failed, standing)
}

/** The project checks lane from the records, with the red results that are not the task's to fix. */
export async function checksLaneOf(
  ctx: Ctx,
  task: Task,
  records: readonly CheckRecord[],
): Promise<LaneRow> {
  // Only a failed check can have a base comparison or a kept-red decision.
  const recorded = settledChecksLane(records)
  if (recorded.state !== "fail") return recorded
  const revision = await buildRevision(ctx, task).catch(() => null)
  return settledChecksLane(records, (await excusedChecks(ctx, task, records, revision)).standing)
}

/** The live or settled checks lane for Verify's current check progress. */
export async function checksLane(
  ctx: Ctx,
  task: Task,
  recorded: readonly CheckRecord[],
  activeCheck: CheckProgress | undefined,
  queuedCheck: boolean,
): Promise<LaneRow> {
  if (activeCheck) {
    const progress =
      activeCheck.files.total !== null
        ? `${activeCheck.files.done} of ${activeCheck.files.total} test files`
        : `command ${activeCheck.i} of ${activeCheck.of}`
    return { ...CHECKS_BASE, state: "running", result: laneResult("running", [progress]) }
  }
  const settled = await checksLaneOf(ctx, task, recorded)
  // A run that waits for the lock leaves the lane waiting, with the last recorded result.
  return queuedCheck ? { ...settled, state: "waiting" } : settled
}

/**
 * The Security scans lane from the last scans `check all` recorded: off in Settings, waiting for the
 * checks, or done with what it found. A scanner that is not installed, or a file a scanner could not
 * read (too large, unparsable), is named and never red: no agent can fix a scanner's limit, and the
 * security review covers what the scans left. The findings count toward nothing: they are records
 * for the reviewers.
 */
export function scansLane(enabled: boolean, scans: TaskScans | null, checking: boolean): LaneRow {
  const row = { id: "scans" as const, who: "QualityLayer itself · no agent" }
  if (!enabled) {
    return {
      ...row,
      state: "skipped",
      result: laneResult("not run", ["off in Settings"]),
      why: "Off in Factories › Standard › Security scans.",
    }
  }
  // The scans run inside the project checks: they run while those run, and wait while those wait.
  if (scans === null) return { ...row, state: checking ? "running" : "waiting", result: "" }
  const ran = scans.results.filter((r) => r.state !== "not_needed" && r.state !== "off")
  const findings = scans.results.reduce((n, r) => n + r.findings.length, 0)
  // A scan that did not run found nothing out: it is named, never counted as clean.
  const notRun = scansNotRun(scans.results)
  const read = ran.filter((r) => !didNotRun(r))
  const unchecked = read.filter((r) => r.notChecked.length > 0).length
  const notNeeded = scans.results.length - ran.length
  const facts = [
    ...(notRun ? [clip(notRun, 60)] : []),
    ...(read.length > 0 || notRun === null
      ? [findings === 0 ? "no findings" : plural(findings, "finding")]
      : []),
    ...(unchecked > 0 ? [`${unchecked} not checked`] : []),
    ...(notNeeded > 0 ? [`${notNeeded} not needed`] : []),
  ]
  return {
    ...row,
    state: "done",
    result: laneResult("done", facts),
    ...(notRun ? { notRun } : {}),
  }
}
