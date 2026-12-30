// Hands a stage's open reviews to fresh reviewers, the way `done` hands out Verify's: one
// helper per review with its brief and an assignment its verdict is recorded under. The agent starts
// them with its own subagents; a review staffed with another agent is started here
// (stage-review-outside.ts).

import { randomUUID } from "node:crypto"
import { basename, dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  ComponentCheckRecord,
  FactoryReviewAssignment,
  FactoryReviewDef,
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../factory-contracts.ts"
import { AGENT_NAMES, type NativeAgent } from "../agents/ids.ts"
import { briefDocuments, briefText, type Helper, salt } from "../briefs.ts"
import { readerPackage } from "../build-package.ts"
import { answerSection, REVIEW_RULES } from "../done/review-briefs.ts"
import { type Files, movedFiles } from "../done/reviews.ts"
import { fileRevision } from "../git/entry-revision.ts"
import { taskDiffCommand } from "../git/task-change.ts"
import { ticketSection } from "../integrations/ticket-file.ts"
import { changeSection } from "../review/cross-diff.ts"
import type { Task } from "../task/store.ts"
import { candidateState } from "./candidate-digest.ts"
import { foundBlock } from "./found-block.ts"
import { environmentForReviews, type ForReviews, notRunWithout } from "./stage-environment.ts"
import { needsEnvironment } from "./stage-map.ts"
import {
  nextOutside,
  type OutsideReviewer,
  outsideRun,
  startOutside,
} from "./stage-review-outside.ts"
import {
  keepOnAttempt,
  needsOtherFamily,
  noOtherFamily,
  type ReviewStanding,
  reviewLabel,
  reviewRecord,
  type StageChange,
  stageChange,
  stageReviews,
  unseenFindings,
} from "./stage-reviews.ts"
import { workerText } from "./stage-text.ts"

/** What a review looks for when the factory gives it no words of its own. */
const KIND_QUESTION: Partial<Record<FactoryReviewDef["kind"], string>> = {
  security: "Security problems this change opens: who can reach them, and what they would get.",
  design: "Whether the changed screens match the Plan and hold up in every state they show.",
}
const ANY_QUESTION =
  "Bugs and regressions this change causes, and tests that would pass without it."

function questionOf(run: ResolvedFactoryRun, review: FactoryReviewDef): string {
  const own = [workerText(run, review.worker)]
  for (const key of [review.component, review.briefFile])
    if (key) own.push(run.pinnedTexts?.[key]?.trim() ?? "")
  return own.filter(Boolean).join("\n\n") || (KIND_QUESTION[review.kind] ?? ANY_QUESTION)
}

/** What the last round of this review found, for the reviewer that reads the fix. */
function earlierFindings(run: ResolvedFactoryRun, reviewId: string): string {
  const record = run.attempts
    .flatMap((attempt) => attempt.checkRecords ?? [])
    .findLast((r) => r.point === "review" && r.stepId === reviewId && r.outcome === "failed")
  if (!record) return ""
  return `## Found in the last round\n\nThe build fixed these since. Check each fix, and what it changed.\n\n${foundBlock([record])}`
}

/** A reviewer that may run no command: its answer, read by stage-review-worker.ts. */
const ANSWER_SECTION = `## Your answer

You run read-only, so your final answer is the record. One line per finding, with the file's path in the repository:

\`bug <critical|high|medium|low> <file>:<line> <what triggers it and what goes wrong>\`

Without one, write \`bugs: none\` and what you read.`

/** `live`: the running product, where the review needs it. */
type Reviewed = { review: FactoryReviewDef; change: StageChange; live?: ForReviews | undefined }

const liveSection = (live: ForReviews | undefined): string => live?.section ?? ""

const questionSection = (run: ResolvedFactoryRun, review: FactoryReviewDef, writes = "") =>
  `## What to look for\n\n${reviewLabel(review)}: ${questionOf(run, review)}${writes}`

/** The same review for another agent: some have no Git, so the change is written to a file. */
async function outsideBrief(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  { review, change, live }: Reviewed,
): Promise<string> {
  return [
    briefText("stage-review"),
    questionSection(run, review),
    ...briefDocuments(await readerPackage(ctx, "review", task)),
    await ticketSection(ctx, task),
    await changeSection(ctx, task, `${change.base}...HEAD`),
    liveSection(live),
    earlierFindings(run, review.id),
    ANSWER_SECTION,
    `The repository is \`${task.repoRoot}\`. Change no file.`,
  ]
    .filter((part) => part !== "")
    .join("\n\n")
}

async function reviewerBrief(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  given: Reviewed & { id: string },
): Promise<string> {
  const { review, id, change, live } = given
  const diff = await taskDiffCommand(ctx, task, change.base)
  const writes =
    review.writes === "tests-and-docs"
      ? "\n\nThis review may also add or correct tests and documentation, and nothing else."
      : ""
  return [
    briefText("stage-review"),
    questionSection(run, review, writes),
    ...briefDocuments(await readerPackage(ctx, "review", task)),
    await ticketSection(ctx, task),
    `## Your change\n\nThe repository is \`${task.repoRoot}\`. The change is \`${diff}\`. It touches ${change.files.length} ${change.files.length === 1 ? "file" : "files"}.`,
    liveSection(live),
    earlierFindings(run, review.id),
    `## Rules\n\n${REVIEW_RULES}`,
    await answerSection(ctx, task, id, { points: false, rated: true }),
  ]
    .filter((part) => part !== "")
    .join("\n\n")
}

/** The model this factory's reviewer runs on, when it is one the working agent can start. */
function modelOf(run: ResolvedFactoryRun, review: FactoryReviewDef, agent: string | null) {
  const binding = review.worker ? run.bindings[review.worker] : undefined
  return binding?.resolvedAgent && binding.resolvedAgent === agent && binding.resolvedModel
    ? { model: binding.resolvedModel }
    : {}
}

export type ReviewHandout = {
  helpers: Helper[]
  standing: ReviewStanding[]
  /** The reviews another agent reads now, one sentence each: the agent waits for them. */
  running: string[]
  /** Why another agent did not take a review it was meant for, one sentence each. */
  notes: string[]
  /** The reviews that are not run because the running product did not start. */
  without: ComponentCheckRecord[]
  /** The files that changed since the reviews handed out now were handed out before. */
  moved: string[]
  /** What those reviews found on the code before. */
  earlier: ComponentCheckRecord[]
}

type StageAt = { run: ResolvedFactoryRun; stage: FactoryStageDef; attempt: StageAttemptRecord }

/** Who takes a review that has no verdict yet: another agent, a helper of the agent at work, or nobody. */
type Taker =
  | { to: "at-work"; said: string }
  | { to: "outside"; reviewer: OutsideReviewer; said: string }
  | { to: "helper"; assignment?: FactoryReviewAssignment; said?: string }
  | { to: "nobody"; why: string; said: string }

const runsOutside = (taker: Taker): taker is Extract<Taker, { to: "at-work" | "outside" }> =>
  taker.to === "at-work" || taker.to === "outside"

async function takerOf(
  ctx: Ctx,
  task: Task,
  { run, attempt }: StageAt,
  { review, assignment }: ReviewStanding,
): Promise<Taker> {
  if (assignment && !assignment.by) return { to: "helper", assignment }
  const label = reviewLabel(review)
  const given = await outsideRun(ctx, task, assignment)
  if (given?.state === "running")
    return { to: "at-work", said: `${label}: ${given.name} is reading the change.` }
  const other = await nextOutside(ctx, task, { run, attempt }, { review, assignment }, given)
  if (other && "by" in other) {
    const instead = other.why ? `${other.why}, so ` : ""
    const said = `${label}: ${instead}${AGENT_NAMES[other.by]} reads the change, started by QualityLayer.`
    return { to: "outside", reviewer: other, said }
  }
  const why = other?.why ?? ""
  if (needsOtherFamily(review)) {
    const reason = why || "none was available here"
    return { to: "nobody", why: reason, said: `${label} is not run: ${reason}.` }
  }
  return {
    to: "helper",
    ...(why ? { said: `${label}: ${why}, so a helper of yours reads it.` } : {}),
  }
}

/** An assignment of the review at this code, with the file its brief goes to. */
function assignmentOf(
  ctx: Ctx,
  task: Task,
  given: {
    review: FactoryReviewDef
    visit: number
    digest: string
    by?: NativeAgent
    ranOn?: string
  },
): FactoryReviewAssignment {
  const { review, visit, digest, by, ranOn } = given
  const briefs = ctx.managedBriefsDir ?? join(task.runtimeDir, "briefs")
  const name = review.id.replace(/[^A-Za-z0-9-]/g, "-").slice(0, 32)
  return {
    id: randomUUID(),
    reviewId: review.id,
    briefFile: join(briefs, `review-${visit}-${name}-${salt(ctx)}.md`),
    candidateDigest: digest,
    at: ctx.clock.now(),
    ...(by ? { by } : {}),
    ...(ranOn ? { ranOn } : {}),
  }
}

async function helperOf(
  ctx: Ctx,
  task: Task,
  { run, stage }: StageAt,
  { review, change, live, assignment }: Reviewed & { assignment: FactoryReviewAssignment },
): Promise<Helper> {
  const progress = basename(assignment.briefFile.replaceAll("\\", "/"), ".md")
  const given = { review, change, live, id: assignment.id }
  return {
    role: "stage-review",
    id: progress,
    name: reviewLabel(review),
    when: "start",
    ...modelOf(run, review, run.bindings[stage.worker]?.resolvedAgent ?? null),
    brief: await reviewerBrief(ctx, task, run, given),
    fallback: `Do this review yourself under the brief's rules, and hand it in with \`--judge "build session, no helpers available"\`.`,
  }
}

/** Keep what was handed out on the attempt, with the reviews nobody runs. */
async function keepHandout(
  ctx: Ctx,
  task: Task,
  attemptId: string,
  kept: { fresh: FactoryReviewAssignment[]; records: ComponentCheckRecord[] },
  standing: readonly ReviewStanding[],
): Promise<void> {
  if (kept.fresh.length + kept.records.length === 0) return
  // The page says at once which reviews this change does not need.
  const idle = standing.flatMap(({ record }) => (record?.outcome === "not-needed" ? [record] : []))
  const saved = await keepOnAttempt(ctx, task, attemptId, {
    reviewAssignments: kept.fresh,
    records: [...kept.records, ...idle],
  })
  if (!saved.ok) throw new Error(saved.error.message)
}

type Change = Awaited<ReturnType<typeof stageChange>>

/** What a stage hands out: new assignments, the other agents to start, the helpers, and what nobody runs. */
type Handed = {
  fresh: FactoryReviewAssignment[]
  starts: [FactoryReviewAssignment, OutsideReviewer][]
  records: ComponentCheckRecord[]
  helpers: Helper[]
}

/** Hands one review to who takes it; nothing where another agent is at it already. */
async function handOut(
  ctx: Ctx,
  task: Task,
  at: StageAt & { change: Change; digest: string },
  { review, taker, live }: Pick<Reviewed, "review" | "live"> & { taker: Taker },
  handed: Handed,
): Promise<void> {
  const { attempt, change, digest } = at
  if (taker.to === "nobody")
    handed.records.push({ ...reviewRecord(review, digest), reason: noOtherFamily(taker.why) })
  if (taker.to === "nobody" || taker.to === "at-work") return
  const by = taker.to === "outside" ? taker.reviewer.by : undefined
  const known = taker.to === "helper" ? taker.assignment : undefined
  const assignment =
    known ??
    assignmentOf(ctx, task, { review, visit: attempt.visit, digest, by, ranOn: live?.ranOn })
  if (!known) handed.fresh.push(assignment)
  if (taker.to === "outside") handed.starts.push([assignment, taker.reviewer])
  else handed.helpers.push(await helperOf(ctx, task, at, { review, change, live, assignment }))
}

/**
 * Where each review stands on the code as it is, with the product running where one of them needs it. A
 * start may write files Git sees, so what the reviews stand on is read after it.
 */
async function standingWithProduct(
  ctx: Ctx,
  task: Task,
  { run, stage, attempt }: StageAt,
  wanted: (review: FactoryReviewDef) => boolean,
) {
  const now = async () => {
    const change = await stageChange(ctx, task)
    const { digest: code, untracked } = await candidateState(ctx, task.repoRoot)
    const digest = code.combinedDigest
    const on = { files: change.files, digest }
    const standing = stageReviews(run, stage, attempt, on).filter((each) => wanted(each.review))
    return { change, digest, standing, paths: new Set([...change.files, ...untracked.keys()]) }
  }
  const before = await now()
  const needed = before.standing.some(
    ({ state, review }) => state !== "settled" && needsEnvironment(stage, [review]),
  )
  if (!needed) return { ...before, running: undefined }
  const running = await environmentForReviews(ctx, task, run)
  return { ...(await now()), running }
}

/** Keeps what each review handed out now was given, and names what changed since it was given last. */
async function movedSinceHandout(
  ctx: Ctx,
  task: Task,
  paths: ReadonlySet<string>,
  fresh: readonly FactoryReviewAssignment[],
): Promise<string[]> {
  if (fresh.length === 0) return []
  const kept = join(task.runtimeDir, "review-files.json")
  const given: Record<string, Files> = await ctx.fs
    .readFile(kept)
    .then(JSON.parse)
    .catch(() => ({}))
  const now: Files = {}
  for (const path of paths) now[path] = await fileRevision(ctx, join(task.repoRoot, path))
  const moved = fresh.flatMap(({ reviewId }) => movedFiles(given[reviewId] ?? now, now))
  const handed = Object.fromEntries(fresh.map(({ reviewId }) => [reviewId, now]))
  await ctx.fs.atomicWrite(kept, `${JSON.stringify({ ...given, ...handed })}\n`)
  return [...new Set(moved)]
}

/**
 * The reviewers this stage still needs, assigned and with their briefs. Asked again on the same code
 * it hands out the same ones: a reviewer that stopped starts again from the same brief.
 */
export async function handOutReviews(
  ctx: Ctx,
  task: Task,
  at: StageAt,
  wanted: (review: FactoryReviewDef) => boolean = () => true,
): Promise<ReviewHandout> {
  const { run, stage, attempt } = at
  const { change, digest, standing, paths, running } = await standingWithProduct(
    ctx,
    task,
    at,
    wanted,
  )
  const liveFor = (review: FactoryReviewDef) =>
    needsEnvironment(stage, [review]) ? running : undefined
  const handed: Handed = { fresh: [], starts: [], records: [], helpers: [] }
  const takers: Taker[] = []
  const without: ComponentCheckRecord[] = []
  for (const { review, ...each } of standing.filter(({ state }) => state !== "settled")) {
    const taker = await takerOf(ctx, task, at, { review, ...each })
    const live = liveFor(review)
    if (live?.down !== undefined && (taker.to === "helper" || taker.to === "outside")) {
      without.push(notRunWithout(review, digest, live.down))
      continue
    }
    takers.push(taker)
    await handOut(ctx, task, { ...at, change, digest }, { review, taker, live }, handed)
  }
  handed.records.push(...without)
  await keepHandout(ctx, task, attempt.attemptId, handed, standing)
  const moved = await movedSinceHandout(ctx, task, paths, handed.fresh)
  for (const [assignment, reviewer] of handed.starts) {
    const review = run.pinnedSpec.reviews[assignment.reviewId] as FactoryReviewDef
    await ctx.fs.mkdir(dirname(assignment.briefFile))
    const brief = await outsideBrief(ctx, task, run, { review, change, live: liveFor(review) })
    await ctx.fs.writeFile(assignment.briefFile, brief)
    await startOutside(ctx, task, assignment, reviewer)
  }
  return {
    helpers: handed.helpers,
    standing,
    without,
    moved,
    earlier: handed.fresh.flatMap(({ reviewId }) =>
      unseenFindings(attempt, run.pinnedSpec.reviews[reviewId] as FactoryReviewDef),
    ),
    running: takers.flatMap((taker) => (runsOutside(taker) ? [taker.said] : [])),
    notes: takers.flatMap((taker) => (runsOutside(taker) || !taker.said ? [] : [taker.said])),
  }
}
