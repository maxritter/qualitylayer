// The rows of Verify, read from the records each time: the project's checks, the scans, and the
// reviewers that are due or have read. Nobody writes them down.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { failureWords } from "../check-failures.ts"
import { readCheckProgress } from "../check-progress.ts"
import { type CheckRecord, latestRuns, readCheckRecords } from "../checks.ts"
import { clip, didNotRun, foundWords, scansNotRun } from "../code-quality/scanners/not-run.ts"
import { readTaskScans, type TaskScans } from "../code-quality/scanners/task-scans.ts"
import { securityScansModeOf } from "../config.ts"
import { projectChecks } from "../docs/commands.ts"
import { taskConfig } from "../factory/task-settings.ts"
import { buildRevision } from "../gate/revision.ts"
import { excusedChecks, type RedStanding } from "../red-checks.ts"
import { planDetailsText, type Task } from "../task/store.ts"
import { type LaneRow, plural } from "./lanes.ts"
import { reviewLanes, secondLane } from "./reader-lanes.ts"

const OURS = "QualityLayer"
const facts = (...parts: (string | false | null)[]): string => parts.filter(Boolean).join(" · ")

function failedChecks(total: number, ours: readonly (RedStanding | undefined)[]): string {
  const news = ours.flatMap((found) => (found?.state === "new_failures" ? found.names : []))
  const shared = ours.reduce(
    (n, found) => n + (found?.state === "new_failures" ? found.known : 0),
    0,
  )
  const unnamed = ours.filter((found) => found?.state !== "new_failures").length
  return facts(
    news.length > 0 && failureWords(news),
    (unnamed > 0 || news.length === 0) && `${unnamed || ours.length} of ${plural(total, "check")}`,
    shared > 0 && `${shared} red before this change`,
  )
}

/** The project's checks as their latest run ended; one the review opens with although it is red says so. */
export function checksLaneOf(
  records: readonly CheckRecord[],
  standing: ReadonlyMap<CheckRecord, RedStanding> = new Map(),
): LaneRow {
  const base = { id: "checks" as const, who: OURS }
  const rows = latestRuns(records.filter(({ scope }) => scope === "all"))
  if (rows.length === 0) return { ...base, state: "waiting", result: "" }
  const failed = rows.filter((row) => !row.ran || row.exit !== 0 || row.notRun !== undefined)
  const ours = failed.flatMap((row) => {
    const found = standing.get(row)
    return found?.state === "on_base" || found?.state === "kept" ? [] : [found]
  })
  if (ours.length > 0) return { ...base, state: "fail", result: failedChecks(rows.length, ours) }
  const known = (state: RedStanding["state"]) =>
    failed.filter((row) => standing.get(row)?.state === state).length
  return {
    ...base,
    state: "done",
    result: facts(
      known("on_base") > 0 && `${known("on_base")} red before this change`,
      known("kept") > 0 && `${known("kept")} still red`,
    ),
  }
}

/** The code changed since the checks last ran: they run on it again before the review opens. */
const AGAIN = { state: "waiting", result: "again on the new code" } as const

/** Whether the checks that ran last ran on other code than there is now. */
async function codeMoved(ctx: Ctx, task: Task, records: readonly CheckRecord[]): Promise<boolean> {
  const last = records.findLast(({ scope }) => scope === "all")
  if (task.stage !== "verify" || last === undefined) return false
  const revision = await buildRevision(ctx, task).catch(() => null)
  return revision !== null && revision !== last.revision
}

async function checksLane(
  ctx: Ctx,
  task: Task,
  records: readonly CheckRecord[],
): Promise<LaneRow | null> {
  const lane = checksLaneOf(records)
  if (lane.state === "waiting")
    return projectChecks((await planDetailsText(ctx, task)) ?? "").length > 0 ? lane : null
  if (lane.state !== "fail") return lane
  // Only a failed check can have been red before, or left red with a reason.
  const revision = await buildRevision(ctx, task).catch(() => null)
  return checksLaneOf(records, (await excusedChecks(ctx, task, records, revision)).standing)
}

/**
 * The scans run with the project's checks. A scanner that is not installed, or a file it could not
 * read, is named and never red.
 */
export function scansLane(scans: TaskScans | null, checking: boolean): LaneRow {
  const base = { id: "scans" as const, who: OURS }
  if (scans === null) return { ...base, state: checking ? "running" : "waiting", result: "" }
  const ran = scans.results.filter(({ state }) => state !== "not_needed" && state !== "off")
  const found = foundWords(scans.results)
  // A scan that did not run found nothing out: it is named, never counted as clean.
  const notRun = scansNotRun(scans.results)
  const read = ran.filter((scan) => !didNotRun(scan))
  const unchecked = read.filter(({ notChecked }) => notChecked.length > 0).length
  return {
    ...base,
    state: "done",
    result: facts(
      notRun ? clip(notRun, 60) : null,
      read.length > 0 && found !== "none found" && found,
      unchecked > 0 && `${unchecked} not checked`,
    ),
    ...(notRun ? { notRun } : {}),
  }
}

/** Until version 17: the rows as 16.0 kept them beside the task. */
async function recordedLanes(ctx: Ctx, task: Task): Promise<LaneRow[] | null> {
  try {
    const path = join(task.runtimeDir, "verify-lanes.json")
    const { lanes } = JSON.parse(await ctx.fs.readFile(path)) as { lanes: LaneRow[] }
    return Array.isArray(lanes) ? lanes : null
  } catch {
    return null
  }
}

export async function verifyLanes(ctx: Ctx, task: Task): Promise<LaneRow[]> {
  const recorded = task.stage === "shipped" ? await recordedLanes(ctx, task) : null
  if (recorded !== null) return recorded
  const records = await readCheckRecords(ctx, task)
  const [moved, checks, scans, progress, config, reviews, second] = await Promise.all([
    codeMoved(ctx, task, records),
    checksLane(ctx, task, records),
    readTaskScans(ctx, task),
    readCheckProgress(ctx, task),
    taskConfig(ctx, task),
    reviewLanes(ctx, task, records),
    secondLane(ctx, task),
  ])
  const checking = progress.some(
    ({ scope, running, queued }) => scope === "all" && running && !queued,
  )
  const now = (lane: LaneRow): LaneRow => (moved ? { id: lane.id, who: lane.who, ...AGAIN } : lane)
  return [
    ...(checks === null ? [] : [now(checks)]),
    ...(securityScansModeOf(config) === "off" && scans === null
      ? []
      : [now(scansLane(scans, checking))]),
    ...reviews,
    ...(second === null ? [] : [second]),
  ]
}
