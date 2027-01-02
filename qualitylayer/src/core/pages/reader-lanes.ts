// Who reads the change at Verify: QualityLayer's own reviewers and the second opinion, due or done.

import type { Ctx } from "../../ctx.ts"
import { isNativeAgent } from "../agents/ids.ts"
import { modelName } from "../agents/model-values.ts"
import type { CheckRecord } from "../checks.ts"
import { readConfig, SESSION_MODEL } from "../config.ts"
import { leftNow, reviewRef, SEAT_NAMES, saidFixed } from "../done/left-open.ts"
import { foundNow, reviewersDue } from "../done/reviewers.ts"
import {
  BUILT_HERE,
  endedWithoutVerdict,
  filesNow,
  isSmall,
  type OwnSeat,
  type Review,
  readEnded,
  readReviews,
} from "../done/reviews.ts"
import { smallerOf } from "../done/smaller.ts"
import { crossReviewStep, readRun } from "../review/cross.ts"
import { readSession, type Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import { readAllVerdictEntries } from "../verdicts-read.ts"
import { type LaneRow, plural } from "./lanes.ts"

const LANE_OF: Record<OwnSeat, "judge" | "security"> = {
  independent: "judge",
  security: "security",
}

/** Who reads now: nobody fresh where Settings keep the helpers in the session. */
async function readBy(ctx: Ctx, task: Task): Promise<string> {
  const { models } = await readConfig(ctx)
  const agent = (await readSession(ctx, task))?.agent
  const helpers = agent !== undefined && isNativeAgent(agent) ? models[agent]?.helpers : undefined
  return helpers === SESSION_MODEL ? BUILT_HERE : ""
}

/** What of a review's smaller findings no longer stands: the files they name hold something else. */
async function smallerFixed(ctx: Ctx, task: Task, { id, seat }: Review, standing: string[]) {
  const said = (await readAllVerdictEntries(ctx, task, id)).flatMap(({ item, verdict, text }) =>
    item === "review" && verdict === "fail" && isSmall(seat, text) ? [text] : [],
  )
  return said.filter((text) => !standing.includes(text))
}

/** Whether the checks passed on other code than the reviewer read, so that its fixes count as done. */
export function provenSince(records: readonly CheckRecord[], answered: number): boolean {
  const runs = records.filter(({ scope }) => scope === "all")
  const read = runs.findLast(({ at }) => at <= answered)?.revision
  const last = runs.at(-1)
  return last === undefined || (last.at > answered && last.revision !== read)
}

async function reviewLane(
  ctx: Ctx,
  task: Task,
  review: Review,
  records: readonly CheckRecord[],
): Promise<LaneRow> {
  const id = LANE_OF[review.seat]
  const ended = await readEnded(ctx, task, review.id)
  const left = await leftNow(ctx, task)
  if (ended === null && (await endedWithoutVerdict(ctx, task, review.id)))
    return { id, who: "", state: "done", result: "no verdict", notRun: "no verdict" }
  if (ended === null)
    return left.has(reviewRef(review.id))
      ? { id, who: "", state: "done", result: "no answer", notRun: "no answer" }
      : { id, who: await readBy(ctx, task), state: "running", result: "" }
  const now = { files: await filesNow(ctx, task), left, fixed: await saidFixed(ctx, task) }
  const { open, fixed } = await foundNow(ctx, task, review, ended, now)
  const row = { id, who: ended.judge, ended: ended.at }
  const found = (await smallerOf(ctx, task, review.seat)).map(({ text }) => text)
  const done = [...fixed.map(({ text }) => text), ...(await smallerFixed(ctx, task, review, found))]
  // A file that moved is no fix yet: the findings count as one number until the checks pass on it.
  const working = task.stage === "verify" && done.length > 0 && !provenSince(records, ended.at)
  if (open.length > 0 || working)
    return {
      ...row,
      state: "fail",
      result: plural(open.length + done.length + found.length, "finding"),
      found: [...open.map(({ text }) => text), ...done, ...found],
    }
  const smaller = [...found, ...done.map((text) => `Fixed: ${text}`)]
  // Shown beside whatever else it found, and never a reason to wait.
  const also = [
    ...(done.length === 0 ? [] : [`${plural(done.length, "finding")} fixed`]),
    ...(found.length === 0 ? [] : [plural(found.length, "smaller finding")]),
  ]
  const result = (...words: string[]) => [...words, ...also].join(" · ")
  // Left with a reason is still open, also what an earlier look of this reviewer found.
  const kept = [...left.values()].filter(({ what }) => what?.startsWith(SEAT_NAMES[review.seat]))
  const why = kept.map((each) => [each.what, each.why].filter(Boolean).join(": "))
  return why.length > 0
    ? {
        ...row,
        state: "fail",
        result: result(`${why.length} left open`),
        found: [...why, ...smaller],
      }
    : smaller.length > 0
      ? { ...row, state: "done", result: result(), found: smaller }
      : { ...row, state: "done", result: "" }
}

/** Whoever read the change, at its latest look; before anybody did, the ones that will. */
export async function reviewLanes(
  ctx: Ctx,
  task: Task,
  records: readonly CheckRecord[] = [],
): Promise<LaneRow[]> {
  const all = await readReviews(ctx, task)
  const known = (["security", "independent"] as const).flatMap((seat) => {
    const review = all.findLast((each) => each.seat === seat)
    return review === undefined ? [] : [review]
  })
  if (known.length > 0)
    return Promise.all(known.map((review) => reviewLane(ctx, task, review, records)))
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

export async function secondLane(ctx: Ctx, task: Task): Promise<LaneRow | null> {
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
    result: run.state === "running" ? "" : found === 0 ? "" : plural(found, "finding"),
  }
}
