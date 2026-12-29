// Hands a stage's open reviews to fresh reviewers, the way `verify judge` hands out Verify's: one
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
import {
  briefDocuments,
  briefProgressSection,
  briefRules,
  briefText,
  type Helper,
  salt,
} from "../briefs.ts"
import { readerPackage } from "../build-package.ts"
import { taskDiffCommand } from "../git/task-change.ts"
import { changeSection } from "../review/cross-diff.ts"
import type { Task } from "../task/store.ts"
import { computeCandidateProofDigest } from "./candidate-digest.ts"
import { foundBlock } from "./found-block.ts"
import {
  type OutsideReviewer,
  outsideReviewer,
  outsideRun,
  startOutside,
  whyEnded,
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

function recordSection(task: Task, id: string): string {
  const verdict = `qualitylayer verdict ${id} review`
  const own = `--task ${task.slug}`
  return [
    "## Record your verdict",
    `One command per finding, as you confirm it:\n\n\`${verdict} fail "<critical|high|medium|low> <file>:<line> <what triggers it and what goes wrong>" ${own}\``,
    `With nothing that has to be fixed:\n\n\`${verdict} pass "<what you read and checked>" ${own}\``,
    `Then finish, always:\n\n\`qualitylayer verdict finish ${id} ${own}\``,
  ].join("\n\n")
}

/** The verdict of a reviewer that may run no command: its answer, read by stage-review-worker.ts. */
const ANSWER_SECTION = `## Record your verdict

You run read-only, so your final answer is the record. Write one line per finding, with the file's path in the repository:

\`FAIL <critical|high|medium|low> <file>:<line> <what triggers it and what goes wrong>\`

With nothing that has to be fixed, one line:

\`PASS <what you read and checked>\``

type Reviewed = { review: FactoryReviewDef; change: StageChange }

const questionSection = (run: ResolvedFactoryRun, review: FactoryReviewDef, writes = "") =>
  `## What to look for\n\n${reviewLabel(review)}: ${questionOf(run, review)}${writes}`

/** The same review for another agent: some have no Git, so the change is written to a file. */
async function outsideBrief(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  { review, change }: Reviewed,
): Promise<string> {
  return [
    briefText("stage-review"),
    questionSection(run, review),
    ...briefDocuments(await readerPackage(ctx, "review", task)),
    await changeSection(ctx, task, `${change.base}...HEAD`),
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
  given: Reviewed & { id: string; progress: string },
): Promise<string> {
  const { review, id, progress, change } = given
  const diff = await taskDiffCommand(ctx, task, change.base)
  const writes =
    review.writes === "tests-and-docs"
      ? "\n\nThis review may also add or correct tests and documentation, and nothing else."
      : ""
  return [
    briefText("stage-review"),
    questionSection(run, review, writes),
    ...briefDocuments(await readerPackage(ctx, "review", task)),
    `## Your change\n\nThe repository is \`${task.repoRoot}\`. The change is \`${diff}\`. It touches ${change.files.length} ${change.files.length === 1 ? "file" : "files"}.`,
    earlierFindings(run, review.id),
    recordSection(task, id),
    briefProgressSection(progress, "each part of the review", task.slug),
    briefRules({ next: true }),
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
  /** What became of the reviews staffed with another agent, one sentence each. */
  outside: string[]
  /** Another agent's review runs now, so the agent waits for it. */
  running: boolean
}

type StageAt = { run: ResolvedFactoryRun; stage: FactoryStageDef; attempt: StageAttemptRecord }

/** Who takes a review that has no verdict yet: another agent, a helper of the agent at work, or nobody. */
type Taker =
  | { to: "at-work"; said: string }
  | { to: "outside"; reviewer: OutsideReviewer; said: string }
  | { to: "helper"; assignment?: FactoryReviewAssignment; said?: string }
  | { to: "nobody"; why: string; said: string }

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
  // What a factory adds to Verify is read by helpers only.
  const other = attempt.surface === "verify" ? null : await outsideReviewer(ctx, task, run, review)
  if (!given && other && "by" in other) {
    const said = `${label}: ${AGENT_NAMES[other.by]} reads the change, started by QualityLayer.`
    return { to: "outside", reviewer: other, said }
  }
  const why = given ? whyEnded(given) : other && "why" in other ? other.why : ""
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
  given: { review: FactoryReviewDef; visit: number; digest: string; by?: NativeAgent },
): FactoryReviewAssignment {
  const { review, visit, digest, by } = given
  const briefs = ctx.managedBriefsDir ?? join(task.runtimeDir, "briefs")
  const name = review.id.replace(/[^A-Za-z0-9-]/g, "-").slice(0, 32)
  return {
    id: randomUUID(),
    reviewId: review.id,
    briefFile: join(briefs, `review-${visit}-${name}-${salt(ctx)}.md`),
    candidateDigest: digest,
    at: ctx.clock.now(),
    ...(by ? { by } : {}),
  }
}

async function helperOf(
  ctx: Ctx,
  task: Task,
  { run, stage }: StageAt,
  { review, change, assignment }: Reviewed & { assignment: FactoryReviewAssignment },
): Promise<Helper> {
  const progress = basename(assignment.briefFile.replaceAll("\\", "/"), ".md")
  const given = { review, change, id: assignment.id, progress }
  return {
    role: "stage-review",
    id: progress,
    when: "start",
    ...modelOf(run, review, run.bindings[stage.worker]?.resolvedAgent ?? null),
    brief: await reviewerBrief(ctx, task, run, given),
    fallback: `Do this review yourself under the brief's rules, and finish it with \`--judge "build session, no helpers available"\`.`,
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
  const change = await stageChange(ctx, task)
  const digest = (await computeCandidateProofDigest(ctx, task.repoRoot)).combinedDigest
  const standing = stageReviews(run, task, stage, attempt, { files: change.files, digest }).filter(
    (each) => wanted(each.review),
  )
  const fresh: FactoryReviewAssignment[] = []
  const starts: [FactoryReviewAssignment, OutsideReviewer][] = []
  const records: ComponentCheckRecord[] = []
  const helpers: Helper[] = []
  const takers: Taker[] = []
  for (const each of standing.filter(({ state }) => state !== "settled")) {
    const { review } = each
    const taker = await takerOf(ctx, task, at, each)
    takers.push(taker)
    if (taker.to === "nobody")
      records.push({ ...reviewRecord(review, digest), reason: noOtherFamily(taker.why) })
    if (taker.to === "nobody" || taker.to === "at-work") continue
    const by = taker.to === "outside" ? taker.reviewer.by : undefined
    const known = taker.to === "helper" ? taker.assignment : undefined
    const assignment =
      known ?? assignmentOf(ctx, task, { review, visit: attempt.visit, digest, by })
    if (!known) fresh.push(assignment)
    if (taker.to === "outside") starts.push([assignment, taker.reviewer])
    else helpers.push(await helperOf(ctx, task, at, { review, change, assignment }))
  }
  await keepHandout(ctx, task, attempt.attemptId, { fresh, records }, standing)
  for (const [assignment, reviewer] of starts) {
    const review = run.pinnedSpec.reviews[assignment.reviewId] as FactoryReviewDef
    await ctx.fs.mkdir(dirname(assignment.briefFile))
    const brief = await outsideBrief(ctx, task, run, { review, change })
    await ctx.fs.writeFile(assignment.briefFile, brief)
    await startOutside(ctx, task, assignment, reviewer)
  }
  return {
    helpers,
    standing,
    outside: takers.flatMap(({ said }) => said ?? []),
    running: takers.some(({ to }) => to === "at-work" || to === "outside"),
  }
}
