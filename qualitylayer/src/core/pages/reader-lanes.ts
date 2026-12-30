// Who reads the change at Verify: QualityLayer's own reviewers and the second opinion, due or done.

import type { Ctx } from "../../ctx.ts"
import { isNativeAgent } from "../agents/ids.ts"
import { modelName } from "../agents/model-values.ts"
import { readConfig, SESSION_MODEL } from "../config.ts"
import { leftNow, reviewRef, SEAT_NAMES } from "../done/left-open.ts"
import { reviewersDue } from "../done/reviewers.ts"
import {
  BUILT_HERE,
  findingsOf,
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

async function reviewLane(ctx: Ctx, task: Task, review: Review): Promise<LaneRow> {
  const id = LANE_OF[review.seat]
  const ended = await readEnded(ctx, task, review.id)
  const left = await leftNow(ctx, task)
  if (ended === null)
    return left.has(reviewRef(review.id))
      ? { id, who: "", state: "done", result: "no answer", notRun: "no answer" }
      : { id, who: await readBy(ctx, task), state: "running", result: "" }
  const words = new Map(review.points.map(({ n, outcome }) => [n, outcome]))
  const found = findingsOf(review.seat, await readAllVerdictEntries(ctx, task, review.id))
  const open = found.filter(
    ({ id: finding, point }) => !left.has(point === undefined ? finding : words.get(point)),
  )
  const row = { id, who: ended.judge, ended: ended.at }
  const smaller = (await smallerOf(ctx, task, review.seat)).map(({ text }) => text)
  // Shown beside whatever else it found, and never a reason to wait.
  const also = smaller.length === 0 ? [] : [plural(smaller.length, "smaller finding")]
  const result = (...words: string[]) => [...words, ...also].join(" · ")
  if (open.length > 0)
    return {
      ...row,
      state: "fail",
      result: result(plural(open.length, "finding")),
      found: [...open.map(({ text }) => text), ...smaller],
    }
  // Left with a reason is still open, also what an earlier look of this reviewer found.
  const kept = [...left.values()].filter(({ what }) => what?.startsWith(SEAT_NAMES[review.seat]))
  const unread = ended.unread ? left.get(reviewRef(review.id)) : undefined
  const why = [...kept, ...(unread ? [unread] : [])].map((each) =>
    [each.what, each.why].filter(Boolean).join(": "),
  )
  return why.length > 0
    ? {
        ...row,
        state: "fail",
        result: result(`${why.length} left open`),
        found: [...why, ...smaller],
      }
    : smaller.length > 0
      ? { ...row, state: "done", result: result(), found: smaller }
      : { ...row, state: "done", result: "nothing to change" }
}

/** Whoever read the change, at its latest look; before anybody did, the ones that will. */
export async function reviewLanes(ctx: Ctx, task: Task): Promise<LaneRow[]> {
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
    result:
      run.state === "running" ? "" : found === 0 ? "nothing to change" : plural(found, "finding"),
  }
}
