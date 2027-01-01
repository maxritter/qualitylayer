// Who reads the change, by one rule, and what came back. One full independent review, and one security
// review where the risk asks for it. What they find is fixed or left with a reason, and the agent decides
// itself whether somebody reads a fix; who changed a sensitive place since is read again by itself.

import { randomUUID } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import { salt } from "../briefs.ts"
import { byCode } from "../code-order.ts"
import { independentReviewModeOf, securityScansModeOf } from "../config.ts"
import { type DonePoint, doneMeansOf } from "../docs/done-means.ts"
import { taskConfig } from "../factory/task-settings.ts"
import { addedReviewers, openFactoryItems } from "../factory-runtime/verify-stage.ts"
import { helperLines, startHelpers } from "../helpers.ts"
import { patchReadme, type Task } from "../task/store.ts"
import { readAllVerdictEntries } from "../verdicts-read.ts"
import { briefPath, fileBriefs, stageAtWork } from "./handout.ts"
import { type Left, leftNow, reviewRef, SEAT_NAMES, saidFixed } from "./left-open.ts"
import { briefOf, type OwnBrief } from "./review-briefs.ts"
import {
  besideCode,
  type Ended,
  endedWithoutVerdict,
  type Files,
  type Finding,
  filesNow,
  findingsOf,
  keepReviews,
  newPoints,
  type OwnSeat,
  type Review,
  readEnded,
  readReviews,
  sensitivePath,
  stands,
} from "./reviews.ts"
import { grewLarge, reasonOf } from "./risk.ts"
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

type Again = { state: "again"; failed: string[]; points: DonePoint[]; moved: string[]; read: Files }

type SeatState =
  | { state: "first" }
  | Again
  | { state: "working"; review: Review }
  | { state: "open"; open: MissingItem[] }
  | { state: "settled" }

/** Where the change stands: its files, what was left with a reason or fixed, and who reads sensitive places. */
type Now = {
  files: Files
  left: ReadonlyMap<unknown, Left>
  fixed: ReadonlyMap<unknown, number>
  places: OwnSeat
}

/**
 * What an answered review is asked to look at once more. A fix is the agent's to prove, so moved code alone
 * calls nobody back: only a sensitive place does, and a large piece of work the person asked for since.
 */
async function lookAgain(
  ctx: Ctx,
  task: Task,
  { seat, files: read }: Review,
  { files, places }: Now,
): Promise<Omit<Again, "failed"> | null> {
  const moved = Object.keys(files)
    .filter((path) => read[path] !== files[path] && !besideCode(path))
    .sort(byCode)
  const points = seat === "independent" ? await newPoints(ctx, task) : []
  if (points.length > 0 && (await grewLarge(ctx, task, read, files)))
    return { state: "again", points, moved, read }
  const sensitive = seat === places ? moved.filter(sensitivePath) : []
  return sensitive.length > 0 ? { state: "again", points: [], moved: sensitive, read } : null
}

/** What a reviewer found last and nobody left: what still stands, and what was fixed since. */
export async function foundNow(
  ctx: Ctx,
  task: Task,
  { id, seat, points }: Review,
  ended: Ended,
  { files, left, fixed }: Omit<Now, "places">,
): Promise<{ open: Finding[]; fixed: Finding[] }> {
  const words = new Map(points.map(({ n, outcome }) => [n, outcome]))
  const keyOf = (each: Finding) => (each.point === undefined ? each.id : words.get(each.point))
  const found = findingsOf(seat, await readAllVerdictEntries(ctx, task, id)).filter(
    (each) => !left.has(keyOf(each)),
  )
  const isOpen = (each: Finding) =>
    stands(each.text, ended.files, files) && (fixed.get(keyOf(each)) ?? 0) <= ended.at
  return { open: found.filter(isOpen), fixed: found.filter((each) => !isOpen(each)) }
}

async function seatState(ctx: Ctx, task: Task, seat: OwnSeat, now: Now): Promise<SeatState> {
  const review = (await readReviews(ctx, task)).findLast((each) => each.seat === seat)
  if (review === undefined) return { state: "first" }
  const ended = await readEnded(ctx, task, review.id)
  // Left while nobody answered: the person reads that it did not run, and it is not asked for again.
  if (ended === null && now.left.has(reviewRef(review.id))) return { state: "settled" }
  // One that ended without a verdict did not run: somebody else reads.
  if (ended === null)
    return (await endedWithoutVerdict(ctx, task, review.id))
      ? { state: "first" }
      : { state: "working", review }
  const found = await foundNow(ctx, task, review, ended, now)
  // A point it failed is named with the points (missing.ts).
  const open = found.open.filter(({ point }) => point === undefined)
  if (open.length > 0)
    return {
      state: "open",
      open: open.map(({ id, text }) => ({
        id,
        what: `${SEAT_NAMES[seat]}: ${JSON.stringify(text)}`,
        leave: true,
      })),
    }
  const again = await lookAgain(ctx, task, review, now)
  return again === null
    ? { state: "settled" }
    : { ...again, failed: found.fixed.map(({ text }) => text) }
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
  /** What changed since the reviewers started now read last. */
  moved: string[]
}

/** Who reads this change and where each stands; whoever read once stays, also when a fix made the change small. */
async function standing(ctx: Ctx, task: Task) {
  const [{ seats, why }, all, files, left, fixed] = await Promise.all([
    reviewersDue(ctx, task),
    readReviews(ctx, task),
    filesNow(ctx, task),
    leftNow(ctx, task),
    saidFixed(ctx, task),
  ])
  const known = new Set([...seats, ...all.map(({ seat }) => seat)])
  const places = known.has("security") ? "security" : "independent"
  const second = await secondOpinion(ctx, task)
  const atWork = second.working === undefined ? [] : [second.working]
  const open = second.open.filter(({ id }) => !left.has(id))
  const due: [OwnSeat, Extract<SeatState, { state: "first" | "again" }>][] = []
  for (const seat of (["independent", "security"] as const).filter((each) => known.has(each))) {
    const state = await seatState(ctx, task, seat, { files, left, fixed, places })
    if (state.state === "working") atWork.unshift(await atWorkLine(ctx, task, state.review))
    else if (state.state === "open") open.unshift(...state.open)
    else if (state.state !== "settled") due.push([seat, state])
  }
  return { security: known.has("security"), why, all, files, atWork, open, due }
}

/** Who still reads, what the others found and how many are due, without starting anybody. */
export async function readersNow(
  ctx: Ctx,
  task: Task,
): Promise<Pick<ReviewState, "atWork" | "open"> & { due: number }> {
  const { atWork, open, due } = await standing(ctx, task)
  return { atWork, open, due: due.length }
}

/**
 * The state of every reviewer that is due; the ones to start are handed out here, together. `early`: only
 * those that need nothing of the checks and scans, which then run while they read.
 */
export async function review(ctx: Ctx, task: Task, early = false): Promise<ReviewState> {
  const { security, why, all, files, atWork, open, due } = await standing(ctx, task)
  const wanted = await Promise.all(
    due
      .filter(([seat]) => !early || seat === "independent")
      .map(([seat, state]) => newReview(ctx, task, { seat, files, all }, state)),
  )
  const factory = early ? { reviewers: [], moved: [] } : await addedReviewers(ctx, task, security)
  const helpers = [
    ...(await Promise.all(wanted.map((each) => briefOf(ctx, task, each)))),
    ...factory.reviewers.map(({ helper }) => helper),
  ]
  const filed = await fileBriefs(ctx, task, helpers)
  const fresh = new Set(filed.start.map(({ id }) => id))
  for (const { helper, required } of factory.reviewers)
    if (required && !fresh.has(helper.id ?? "")) atWork.push(stageAtWork(ctx, task, helper))
  await keepReviews(
    ctx,
    task,
    wanted.map(({ review: made }) => made),
  )
  await startHelpers(ctx, task, filed.helpers)
  await countRounds(ctx, task)
  return {
    start: filed.start,
    atWork,
    open,
    how: filed.how,
    why,
    moved: [...new Set([...wanted.flatMap(({ moved = [] }) => moved), ...factory.moved])],
  }
}

/** The files as this reader has read them once it is done: what it is not given keeps what it read before. */
const givenTo = (state: Extract<SeatState, { state: "first" | "again" }>, files: Files): Files =>
  state.state === "first"
    ? files
    : {
        ...state.read,
        ...Object.fromEntries(state.moved.map((path) => [path, files[path] ?? ""])),
      }

async function newReview(
  ctx: Ctx,
  task: Task,
  { seat, files, all }: { seat: OwnSeat; files: Files; all: readonly Review[] },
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
    files: givenTo(state, files),
    points: seat === "independent" ? points.map(({ n, outcome }) => ({ n, outcome })) : [],
    ...(state.state === "again" ? { again: state.failed } : {}),
  }
  return {
    review: made,
    name: SEAT_NAMES[seat],
    files: Object.keys(files),
    ...(state.state === "again" ? { moved: state.moved } : {}),
  }
}

async function atWorkLine(ctx: Ctx, task: Task, { id, helper, seat }: Review): Promise<string> {
  const line = (await helperLines(ctx, task)).find(({ id }) => id === helper)?.line
  return `${reviewRef(id)} · ${SEAT_NAMES[seat]}${line ? ` ("${line}")` : ""}: ${briefPath(ctx, task, helper)}`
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
