// Who reads the change, by one rule, and what came back. All that are due go out together and are
// waited for together. A review reads the whole change once; afterwards only what failed and what
// changed since is looked at again.

import { randomUUID } from "node:crypto"
import { type Ctx, ok, type Result } from "../../ctx.ts"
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
import { type Left, leftNow, reviewRef, SEAT_NAMES } from "./left-open.ts"
import { briefOf, type OwnBrief } from "./review-briefs.ts"
import {
  besideCode,
  type Ended,
  type Files,
  type Finding,
  filesNow,
  findingsOf,
  keepReviews,
  movedFiles,
  newPoints,
  type OwnSeat,
  type Review,
  readEnded,
  readReviews,
  sensitivePath,
} from "./reviews.ts"
import { reasonOf } from "./risk.ts"
import { readRounds } from "./rounds.ts"
import { fixesToRead } from "./said-fixed.ts"
import { secondOpinion } from "./second-opinion.ts"
import { type Smaller, smallerOf, smallerTouched } from "./smaller.ts"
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

/** What of the change moved so that a pass has to be looked at again. */
function movedSince(
  review: Review,
  ended: Ended,
  now: Files,
  smaller: readonly Smaller[],
): string[] {
  const code = movedFiles(review.files, now).filter((path) => !besideCode(path))
  // A test or a text in a sensitive place counts too, once it moved after the reviewer's own additions.
  const sensitive = movedFiles(ended.files, now).filter(sensitivePath)
  // So does a file it named in a smaller finding: only it can say that the finding is gone.
  const named = smallerTouched(smaller, ended.files, now)
  const moved = [...new Set([...code, ...sensitive, ...named])].sort(byCode)
  if (review.seat === "independent" || ended.result === "fail") return moved
  // The security reviewer reads again what is sensitive; the rest is the independent reviewer's.
  return moved.filter((path) => sensitivePath(path) || named.includes(path))
}

/** An answer that holds more than the lines it was asked for: the session reads all of it, once. */
const toRead = (seat: OwnSeat, id: string, { answer }: Ended): MissingItem => ({
  id,
  what: `${SEAT_NAMES[seat]}: its answer says more than QualityLayer can sort. Read all of it and fix what it finds`,
  ...(answer === undefined ? {} : { log: answer }),
  leave: true,
})

/** What an answered review wants looked at again, once something moved after it. */
async function lookAgain(
  ctx: Ctx,
  task: Task,
  {
    review,
    ended,
    found,
    unread,
  }: { review: Review; ended: Ended; found: Finding[]; unread: boolean },
  now: Files,
): Promise<SeatState> {
  const added = review.seat === "independent" ? await newPoints(ctx, task) : []
  const smaller = await smallerOf(ctx, task, review.seat)
  const moved = movedSince(review, ended, now, smaller)
  const fixes = (await fixesToRead(ctx, task, review.seat)).filter(
    ({ id }) => !found.some((each) => each.id === id),
  )
  if (found.length + fixes.length + moved.length + added.length === 0 && !unread)
    return { state: "settled" }
  const again = new Set([
    ...[...found, ...fixes].map(({ point }) => point),
    ...added.map(({ n }) => n),
  ])
  const failed = found.map(({ text, point }) =>
    point === undefined ? text : `Point ${point}: ${text}`,
  )
  const fixed = fixes.map(
    ({ text }) => `Said to be fixed; report it again if it still stands: ${text}`,
  )
  const whole = unread ? [`What it said is in ${ended.answer ?? "its answer"}.`] : []
  const small = smaller
    .filter((each) => smallerTouched([each], ended.files, now).length > 0)
    .map(({ text }) => `Smaller; report it again if it still stands: ${text}`)
  const points = (await doneMeansOf(ctx, task)).filter(({ n }) => again.has(n))
  return { state: "again", failed: [...failed, ...fixed, ...whole, ...small], points, moved }
}

async function seatState(
  ctx: Ctx,
  task: Task,
  seat: OwnSeat,
  now: Files,
  left: ReadonlyMap<unknown, Left>,
): Promise<SeatState> {
  const review = (await readReviews(ctx, task)).findLast((each) => each.seat === seat)
  if (review === undefined) return { state: "first" }
  const ended = await readEnded(ctx, task, review.id)
  const id = reviewRef(review.id)
  // Left while nobody answered: the person reads that it did not run, and it is not asked for again.
  if (ended === null) return left.has(id) ? { state: "settled" } : { state: "working", review }
  const words = new Map(review.points.map(({ n, outcome }) => [n, outcome]))
  const found = findingsOf(seat, await readAllVerdictEntries(ctx, task, review.id)).filter(
    ({ id, point }) => !left.has(point === undefined ? id : words.get(point)),
  )
  const unread = ended.unread === true && !left.has(id)
  const open = [
    ...(unread ? [toRead(seat, id, ended)] : []),
    ...found.map(({ id, text }) => ({
      id,
      what: `${SEAT_NAMES[seat]}: ${JSON.stringify(text)}`,
      leave: true,
    })),
  ]
  // Its own tests came with the review; a fix is what moved after it ended.
  const fixed = movedFiles(ended.files, now).length > 0
  return open.length > 0 && !fixed
    ? { state: "open", open }
    : lookAgain(ctx, task, { review, ended, found, unread }, now)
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

/** The state of every reviewer that is due; the ones to start are handed out here, together. */
export async function review(ctx: Ctx, task: Task): Promise<Result<ReviewState>> {
  const [{ seats, why }, all, now, left] = await Promise.all([
    reviewersDue(ctx, task),
    readReviews(ctx, task),
    filesNow(ctx, task),
    leftNow(ctx, task),
  ])
  // Whoever read once goes on reading, also when a fix made the change small again.
  const known = new Set([...seats, ...all.map(({ seat }) => seat)])
  const wanted: OwnBrief[] = []
  const atWork: string[] = []
  const open: MissingItem[] = []
  const moved: string[] = []
  for (const seat of (["independent", "security"] as const).filter((each) => known.has(each))) {
    const state = await seatState(ctx, task, seat, now, left)
    if (state.state === "working") atWork.push(await atWorkLine(ctx, task, state.review))
    else if (state.state === "open") open.push(...state.open)
    else if (state.state !== "settled") {
      if (state.state === "again") moved.push(...state.moved)
      wanted.push(await newReview(ctx, task, { seat, files: now, all }, state))
    }
  }
  const second = await secondOpinion(ctx, task)
  if (second.working !== undefined) atWork.push(second.working)
  open.push(...second.open.filter(({ id }) => !left.has(id)))
  const factory = await addedReviewers(ctx, task, known.has("security"))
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
  return ok({
    start: filed.start,
    atWork,
    open,
    how: filed.how,
    why,
    moved: [...new Set([...moved, ...factory.moved])],
  })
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
    files,
    points: seat === "independent" ? points.map(({ n, outcome }) => ({ n, outcome })) : [],
    ...(state.state === "again" ? { again: state.failed } : {}),
  }
  return {
    review: made,
    name: SEAT_NAMES[seat],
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
