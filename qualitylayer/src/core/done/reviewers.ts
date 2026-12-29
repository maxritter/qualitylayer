// Who reads the change, by one rule, and what came back. All that are due go out together and are
// waited for together. A review reads the whole change once; afterwards only what failed and what
// changed since is looked at again.

import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { salt } from "../briefs.ts"
import { agentControlPaths } from "../code-quality/scanners/agent-controls.ts"
import { independentReviewModeOf, securityScansModeOf } from "../config.ts"
import { type DonePoint, doneMeansOf } from "../docs/done-means.ts"
import { taskConfig } from "../factory/task-settings.ts"
import { addedReviewers, openFactoryItems } from "../factory-runtime/verify-stage.ts"
import { helperLines, startHelpers } from "../helpers.ts"
import { SENSITIVE_REVIEW_PATH } from "../review-modes.ts"
import { patchReadme, readEvents, type Task } from "../task/store.ts"
import { readAllVerdictEntries } from "../verdicts-read.ts"
import { briefOf, fileBriefs, type OwnBrief } from "./review-briefs.ts"
import {
  besideCode,
  type Ended,
  type Files,
  filesNow,
  findingsOf,
  keepReviews,
  movedFiles,
  newPoints,
  type OwnSeat,
  type Review,
  readEnded,
  readReviews,
} from "./reviews.ts"
import { reasonOf } from "./risk.ts"
import { readRounds } from "./rounds.ts"
import { secondOpinion } from "./second-opinion.ts"
import type { Handout, MissingItem } from "./types.ts"

/** The reviewers QualityLayer hands out itself. A second opinion and a factory's own have settings of theirs. */
export async function reviewersDue(
  ctx: Ctx,
  task: Task,
): Promise<{ seats: OwnSeat[]; why: string }> {
  const config = await taskConfig(ctx, task)
  const mode = independentReviewModeOf(config)
  const says = (word: string) => task.overrides.includes(word)
  const reason = await reasonOf(ctx, task)
  const independent = mode === "always" || (mode === "auto" && reason !== null)
  const security =
    !says("-security") &&
    (says("+security") || (reason?.risky === true && securityScansModeOf(config) !== "off"))
  return {
    seats: [
      ...(independent ? (["independent"] as const) : []),
      ...(security ? (["security"] as const) : []),
    ],
    why: reason?.why ?? (mode === "always" ? "the person has every change read" : ""),
  }
}

type SeatState =
  | { state: "first" }
  | { state: "again"; failed: string[]; points: DonePoint[]; moved: string[] }
  | { state: "working"; review: Review }
  | { state: "open"; open: MissingItem[] }
  | { state: "settled" }

const NAMES: Record<OwnSeat, string> = {
  independent: "Independent review",
  security: "Security review",
}

/** What failed and was left with a reason; for a point, in the words it had then. */
export async function leftOf(ctx: Ctx, task: Task): Promise<Set<unknown>> {
  const left = (await readEvents(ctx, task)).filter((event) => event.event === "point_left")
  return new Set(left.map((event) => event.asked ?? event.id))
}

/** What of the change moved so that a pass has to be looked at again. */
function movedSince(review: Review, ended: Ended, now: Files): string[] {
  const code = movedFiles(review.files, now).filter((path) => !besideCode(path))
  if (review.seat === "independent" || ended.result === "fail") return code
  // The security reviewer reads again what is sensitive; the rest is the independent reviewer's.
  return code.filter(
    (path) => SENSITIVE_REVIEW_PATH.test(path) || agentControlPaths([path]).length > 0,
  )
}

async function seatState(
  ctx: Ctx,
  task: Task,
  seat: OwnSeat,
  now: Files,
  left: ReadonlySet<unknown>,
): Promise<SeatState> {
  const review = (await readReviews(ctx, task)).findLast((each) => each.seat === seat)
  if (review === undefined) return { state: "first" }
  const ended = await readEnded(ctx, task, review.id)
  if (ended === null) return { state: "working", review }
  const words = new Map(review.points.map(({ n, outcome }) => [n, outcome]))
  const found = findingsOf(seat, await readAllVerdictEntries(ctx, task, review.id)).filter(
    ({ id, point }) => !left.has(point === undefined ? id : words.get(point)),
  )
  const added = seat === "independent" ? await newPoints(ctx, task) : []
  // Its answer says neither what it found nor that it found nothing: the session reads it once.
  const unread = `review:${review.id.slice(0, 8)}`
  if (ended.unread && !left.has(unread) && movedFiles(ended.files, now).length === 0)
    return {
      state: "open",
      open: [
        {
          id: unread,
          what: `${NAMES[seat]}: its answer names neither a bug nor that there is none. Read it and fix what it says`,
          ...(ended.answer === undefined ? {} : { log: ended.answer }),
          leave: true,
        },
      ],
    }
  const failed = found.map(({ text, point }) =>
    point === undefined ? text : `Point ${point}: ${text}`,
  )
  const points = (await doneMeansOf(ctx, task)).filter(
    ({ n }) => found.some(({ point }) => point === n) || added.some((point) => point.n === n),
  )
  // Its own tests came with the review; a fix is what moved after it ended.
  const fixed = movedFiles(ended.files, now).length > 0
  if (found.length > 0 && !fixed)
    return {
      state: "open",
      open: found.map(({ id, text }) => ({
        id,
        what: `${NAMES[seat]}: ${JSON.stringify(text)}`,
        leave: true,
      })),
    }
  const moved = movedSince(review, ended, now)
  return found.length > 0 || moved.length > 0 || added.length > 0
    ? { state: "again", failed, points, moved }
    : { state: "settled" }
}

export type ReviewState = {
  /** Reviewers to start now. */
  start: Handout[]
  /** Who still reads, each with its brief. */
  atWork: string[]
  /** What they want changed, once everybody has answered. */
  open: MissingItem[]
  /** How this agent starts a helper. */
  how: string
  why: string
}

/** The state of every reviewer that is due; the ones to start are handed out here, together. */
export async function review(ctx: Ctx, task: Task): Promise<Result<ReviewState>> {
  const [{ seats, why }, all, now, left] = await Promise.all([
    reviewersDue(ctx, task),
    readReviews(ctx, task),
    filesNow(ctx, task),
    leftOf(ctx, task),
  ])
  // Whoever read once goes on reading, also when a fix made the change small again.
  const known = new Set([...seats, ...all.map(({ seat }) => seat)])
  const wanted: OwnBrief[] = []
  const atWork: string[] = []
  const open: MissingItem[] = []
  for (const seat of (["independent", "security"] as const).filter((each) => known.has(each))) {
    const state = await seatState(ctx, task, seat, now, left)
    if (state.state === "working") atWork.push(await atWorkLine(ctx, task, state.review))
    else if (state.state === "open") open.push(...state.open)
    else if (state.state !== "settled")
      wanted.push(await newReview(ctx, task, seat, now, all, state))
  }
  const second = await secondOpinion(ctx, task)
  if (second.working !== undefined) atWork.push(second.working)
  open.push(...second.open.filter(({ id }) => !left.has(id)))
  const factory = await addedReviewers(ctx, task, known.has("security"))
  const helpers = [
    ...(await Promise.all(wanted.map((each) => briefOf(ctx, task, each)))),
    ...factory,
  ]
  const filed = await fileBriefs(ctx, task, helpers)
  await keepReviews(
    ctx,
    task,
    wanted.map(({ review: made }) => made),
  )
  await startHelpers(ctx, task, filed.helpers)
  await countRounds(ctx, task)
  return ok({ start: filed.start, atWork, open, how: filed.how, why })
}

async function newReview(
  ctx: Ctx,
  task: Task,
  seat: OwnSeat,
  files: Files,
  all: readonly Review[],
  state: Extract<SeatState, { state: "first" | "again" }>,
): Promise<OwnBrief> {
  const points = state.state === "first" ? await doneMeansOf(ctx, task) : state.points
  const round = all.filter((each) => each.seat === seat).length + 1
  const made: Review = {
    id: randomUUID(),
    seat,
    round,
    at: ctx.clock.now(),
    helper: `${seat === "independent" ? "j" : "s"}${round}-${salt(ctx)}`,
    files,
    points: seat === "independent" ? points.map(({ n, outcome }) => ({ n, outcome })) : [],
    ...(state.state === "again" ? { again: state.failed } : {}),
  }
  return {
    review: made,
    name: NAMES[seat],
    ...(state.state === "again" ? { moved: state.moved } : {}),
  }
}

async function atWorkLine(ctx: Ctx, task: Task, { helper, seat }: Review): Promise<string> {
  const line = (await helperLines(ctx, task)).find(({ id }) => id === helper)?.line
  const brief = join(ctx.managedBriefsDir ?? join(task.runtimeDir, "briefs"), `${helper}.md`)
  return `${NAMES[seat]}${line ? ` ("${line}")` : ""}: ${brief}`
}

/** The task counts the independent reviewer's rounds that ended, as every page that shows them does. */
async function countRounds(ctx: Ctx, task: Task): Promise<void> {
  const last = (await readRounds(ctx, task)).at(-1)?.n ?? 0
  if (last > task.iterations) await patchReadme(ctx, task, { iterations: last })
}

/** What a factory's own reviewers found; the ones without a verdict are at work. */
export async function factoryReviews(
  ctx: Ctx,
  task: Task,
): Promise<Awaited<ReturnType<typeof openFactoryItems>>> {
  return (await openFactoryItems(ctx, task, false)).filter(({ source }) => source === "judge")
}
