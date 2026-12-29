// The rows of Verify, read from the records each time: the project's checks, the scans, and the
// reviewers that are due or have read. Nobody writes them down.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { modelName } from "../agents/model-values.ts"
import { failureWords } from "../check-failures.ts"
import { readCheckProgress } from "../check-progress.ts"
import { type CheckRecord, latestRuns, readCheckRecords } from "../checks.ts"
import { clip, didNotRun, foundWords, scansNotRun } from "../code-quality/scanners/not-run.ts"
import { readTaskScans, type TaskScans } from "../code-quality/scanners/task-scans.ts"
import { securityScansModeOf } from "../config.ts"
import { projectChecks } from "../docs/commands.ts"
import { leftOf, reviewersDue } from "../done/reviewers.ts"
import { findingsOf, type OwnSeat, type Review, readEnded, readReviews } from "../done/reviews.ts"
import { taskConfig } from "../factory/task-settings.ts"
import { buildRevision } from "../gate/revision.ts"
import { excusedChecks, type RedStanding } from "../red-checks.ts"
import { crossReviewStep, readRun } from "../review/cross.ts"
import { planDetailsText, type Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import { readAllVerdictEntries } from "../verdicts-read.ts"
import type { LaneRow } from "./lanes.ts"

const OURS = "QualityLayer"
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`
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
      plural(rows.length, "check"),
    ),
  }
}

async function checksLane(ctx: Ctx, task: Task): Promise<LaneRow | null> {
  const records = await readCheckRecords(ctx, task)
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
      (read.length > 0 || notRun === null) && (found === "none found" ? "no findings" : found),
      unchecked > 0 && `${unchecked} not checked`,
    ),
    ...(notRun ? { notRun } : {}),
  }
}

const LANE_OF: Record<OwnSeat, "judge" | "security"> = {
  independent: "judge",
  security: "security",
}

async function reviewLane(ctx: Ctx, task: Task, review: Review): Promise<LaneRow> {
  const id = LANE_OF[review.seat]
  const ended = await readEnded(ctx, task, review.id)
  if (ended === null) return { id, who: "", state: "running", result: "" }
  const left = await leftOf(ctx, task)
  const words = new Map(review.points.map(({ n, outcome }) => [n, outcome]))
  const found = findingsOf(review.seat, await readAllVerdictEntries(ctx, task, review.id))
  const open = found.filter(
    ({ id: finding, point }) => !left.has(point === undefined ? finding : words.get(point)),
  )
  const row = { id, who: ended.judge }
  if (open.length > 0)
    return {
      ...row,
      state: "fail",
      result: plural(open.length, "finding"),
      found: open.map(({ text }) => text),
    }
  return {
    ...row,
    state: "done",
    result: found.length > 0 ? `${found.length} left open` : "nothing to change",
  }
}

/** Whoever read the change, at its latest look; before anybody did, the ones that will. */
async function reviewLanes(ctx: Ctx, task: Task): Promise<LaneRow[]> {
  const all = await readReviews(ctx, task)
  const known = (["security", "independent"] as const).flatMap((seat) => {
    const review = all.findLast((each) => each.seat === seat)
    return review === undefined ? [] : [review]
  })
  if (known.length > 0) return Promise.all(known.map((review) => reviewLane(ctx, task, review)))
  // Asked only while the agents check: once the person reviews, nobody is due any more.
  if (task.stage !== "verify" || (await readVerifyMode(ctx, task)) === "yours") return []
  const { seats } = await reviewersDue(ctx, task)
  return seats
    .toReversed()
    .map((seat) => ({ id: LANE_OF[seat], who: "", state: "waiting", result: "" }))
}

const SECOND_STATE = {
  running: "running",
  done: "done",
  failed: "fail",
  timed_out: "fail",
} as const

async function secondLane(ctx: Ctx, task: Task): Promise<LaneRow | null> {
  const run = await readRun(ctx, task, "verify")
  if (run === null) {
    if (task.stage !== "verify" || (await readVerifyMode(ctx, task)) === "yours") return null
    const due = await crossReviewStep(ctx, task, "verify").catch(() => null)
    return due === null ? null : { id: "second", who: "", state: "waiting", result: "" }
  }
  // A second opinion that did not finish holds nothing: the facts name it among what did not run.
  if (SECOND_STATE[run.state] === "fail") return null
  const found = run.findings ?? 0
  return {
    id: "second",
    who: `${run.name} · ${modelName(run.by, run.model)}`,
    state: SECOND_STATE[run.state],
    result:
      run.state === "running" ? "" : found === 0 ? "nothing to change" : plural(found, "finding"),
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
  const [checks, scans, progress, config, reviews, second] = await Promise.all([
    checksLane(ctx, task),
    readTaskScans(ctx, task),
    readCheckProgress(ctx, task),
    taskConfig(ctx, task),
    reviewLanes(ctx, task),
    secondLane(ctx, task),
  ])
  const checking = progress.some(
    ({ scope, running, queued }) => scope === "all" && running && !queued,
  )
  return [
    ...(checks === null ? [] : [checks]),
    ...(securityScansModeOf(config) === "off" && scans === null
      ? []
      : [scansLane(scans, checking)]),
    ...reviews,
    ...(second === null ? [] : [second]),
  ]
}
