// `done` in a factory's own stage: it ends. The agent says it is done; QualityLayer runs the
// stage's checks on the code as it is and reads the reviews its reviewers recorded, and the result
// decides where the run goes. The agent never supplies a result.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type {
  ComponentCheckRecord,
  FactoryStageDef,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import { leftNow } from "../done/left-open.ts"
import type { Way } from "../engine-client/contract.ts"
import { refused } from "../next/refusal.ts"
import { consumePendingWakes, readPendingWakes } from "../run/pending-wake.ts"
import { notedPage } from "../stop/reply.ts"
import { currentStop } from "../stop/stops.ts"
import { advance } from "../task/machine.ts"
import type { Task } from "../task/store.ts"
import { computeCandidateProofDigest } from "./candidate-digest.ts"
import type { ReducerEvent } from "./reducer.ts"
import { holdsStage } from "./stage-findings.ts"
import { stageGateHold, standardSurface } from "./stage-hold.ts"
import { outsideOpen } from "./stage-review-outside.ts"
import { stageNow } from "./stage-review-since.ts"
import {
  keepOnAttempt,
  type ReviewStanding,
  reviewLabel,
  reviewRecord,
  stageReviews,
} from "./stage-reviews.ts"
import { keepSuite } from "./stage-suite.ts"
import { type At, type StageResult, suiteResult } from "./stage-suite-result.ts"
import { pinnedRunOf } from "./stage-text.ts"
import { wayProblem } from "./ways.ts"

const bad = (message: string) => err({ code: "bad_args", message })

/** The factory's own stage at work, named by its attempt, and left by a way it has. */
async function stageAtWork(ctx: Ctx, task: Task, { attemptId, way }: Given): Promise<Result<At>> {
  const run = await pinnedRunOf(ctx, task)
  const attempt = run?.attempts.find((each) => each.attemptId === run.executingAttemptId)
  const stage = attempt ? run?.pinnedSpec.blueprint.stages[attempt.stageId] : undefined
  if (!run || !attempt || !stage || run.status !== "running")
    return refused("No stage of this task's factory is at work.", [
      { what: "where the task is", move: "qualitylayer next" },
    ])
  if (attemptId !== attempt.attemptId)
    return refused(`${stage.displayName} is the stage at work.`, [
      {
        what: "its current attempt",
        move: `qualitylayer done --attempt ${attempt.attemptId}`,
      },
    ])
  if (standardSurface(stage))
    return bad("This stage is the task's Plan, build or Verify, not one of the factory's own.")
  const unnamed = wayProblem(run, stage, way)
  return unnamed === null ? ok({ run, stage, attempt }) : bad(unnamed)
}

/** The stage's reviews as records, or the refusal that names the ones without a verdict. */
async function reviewResults(
  ctx: Ctx,
  task: Task,
  at: At,
  digest: string,
): Promise<Result<ReviewStanding[]>> {
  const { run, stage, attempt } = at
  const { change, since } = await stageNow(ctx, task, run)
  const reviews = stageReviews(run, stage, attempt, { files: change.files, digest, since })
  // Another agent's review was started, so it is waited for even where the factory does not need it.
  const waiting = reviews.filter(
    (each) => each.state !== "settled" && (each.review.required || each.assignment?.by),
  )
  if (waiting.length === 0) return ok(reviews)
  const outside = await Promise.all(waiting.map((each) => outsideOpen(ctx, task, each)))
  return refused(
    `${stage.displayName} waits for ${waiting.length === 1 ? "a review" : `${waiting.length} reviews`}.`,
    waiting.map(
      ({ review, state }, at) =>
        outside[at] ?? {
          what:
            state === "at-work"
              ? `${reviewLabel(review)}: its reviewer has recorded no verdict yet`
              : `${reviewLabel(review)}: no verdict on this code`,
          move:
            state === "at-work"
              ? "let it finish; if it stopped, start a fresh one with the same brief"
              : "qualitylayer done",
        },
    ),
    "review_pending",
  )
}

/** An optional review nobody finished is recorded as not run; a settled one keeps its record. */
function reviewRecords(reviews: readonly ReviewStanding[], digest: string): ComponentCheckRecord[] {
  return reviews.map(
    ({ review, record }) =>
      record ?? { ...reviewRecord(review, digest), reason: "Its reviewer recorded no verdict." },
  )
}

function eventOf(
  attemptId: string,
  suite: StageResult,
  reviews: ReviewStanding[],
  left: ReadonlyMap<unknown, unknown> = new Map(),
) {
  const { candidate, fact } = suite
  const read = reviewRecords(reviews, candidate.combinedDigest)
  const records = [...suite.records, ...read]
  if (reviews.length === 0)
    return { type: "suite.completed" as const, attemptId, candidate, records, fact }
  const required = new Map(
    reviews.flatMap(({ review }) => (review.required ? [[review.id, review] as const] : [])),
  )
  return {
    type: "reviews.completed" as const,
    attemptId,
    candidate,
    records,
    blocking: read.some((record) => {
      const review = required.get(record.stepId)
      return review !== undefined && holdsStage(review, record, left)
    }),
    unambiguousFindings: read.reduce((sum, record) => sum + record.findings.length, 0),
    ambiguousFindings: 0,
  }
}

/** A stage that ends in a person's decision keeps its good result and waits; a bad one goes back. */
async function behindGate(
  ctx: Ctx,
  task: Task,
  { attempt }: At,
  event: ReturnType<typeof eventOf>,
): Promise<Result<ReducerEvent>> {
  const back = event.type === "suite.completed" ? event.fact === "suite.failed" : event.blocking
  if (back || !attempt.gates.some((gate) => gate.state === "pending")) return ok(event)
  const { attemptId, records, candidate } = event
  const kept = await keepOnAttempt(ctx, task, attemptId, { records, candidate })
  return kept.ok ? ok({ type: "stage.completed", attemptId, candidate }) : kept
}

type Given = {
  attemptId?: string
  notRun?: string
  output?: string
  /** The way the stage is left by, where the factory has several in words. */
  way?: Way
  /** For a round: where its checks run instead of the checkout (round-frozen.ts). */
  suiteIn?: () => Promise<{ ctx: Ctx; root: string }>
}

/** The stage's result as the reducer's event, or what still holds the stage. */
async function resultEvent(
  ctx: Ctx,
  task: Task,
  at: At,
  { notRun, suiteIn }: Given,
): Promise<Result<ReducerEvent>> {
  const { stage, attempt } = at
  if (!stage.suite && !stage.parallel?.length) {
    // A stage that ends in a publication (a staged PR) names the exact tree the person publishes.
    const publishes = Object.values(stage.gates).some((gate) => gate.kind === "publish")
    return ok({
      type: "stage.completed",
      attemptId: attempt.attemptId,
      ...(publishes ? { candidate: await computeCandidateProofDigest(ctx, task.repoRoot) } : {}),
    })
  }
  const place = await suiteIn?.()
  const suite = place
    ? await suiteResult(place.ctx, { ...task, repoRoot: place.root }, at, notRun)
    : await suiteResult(ctx, task, at, notRun)
  if (!suite.ok) return suite
  if (suite.data.fact === "suite.failed") return ok(eventOf(attempt.attemptId, suite.data, []))
  const reviews = await reviewResults(ctx, task, at, suite.data.candidate.combinedDigest)
  if (!reviews.ok) {
    await keepSuite(ctx, task, attempt.attemptId, suite.data)
    return reviews
  }
  return behindGate(
    ctx,
    task,
    at,
    eventOf(attempt.attemptId, suite.data, reviews.data, await leftNow(ctx, task)),
  )
}

/** The person's last decision on this run has reached the agent once a stage ends after it. */
async function decisionHeard(ctx: Ctx, task: Task, runId: string): Promise<void> {
  const heard = (await readPendingWakes(ctx, task)).filter(
    ({ trigger }) => trigger.kind === "factory-gate" && trigger.runId === runId,
  )
  if (heard.length === 0) return
  await consumePendingWakes(
    ctx,
    task,
    "factory-complete",
    heard.map((wake) => wake.id),
  )
}

export type CompletedStage = {
  run: ResolvedFactoryRun
  stage: FactoryStageDef
  /** The stage's own results, for the reply. */
  records: readonly ComponentCheckRecord[]
  /** What is left to do on the page the person reads now, in words; absent when nothing is. */
  page?: string
}

export async function completeStage(
  ctx: Ctx,
  task: Task,
  given: Given,
): Promise<Result<CompletedStage>> {
  const found = await stageAtWork(ctx, task, given)
  if (!found.ok) return found
  const { stage, attempt } = found.data
  if (given.output) {
    const kept = await keepOnAttempt(ctx, task, attempt.attemptId, { output: given.output })
    if (!kept.ok) return kept
  }
  const stop = await currentStop(ctx, task)
  const event = await resultEvent(ctx, task, found.data, given)
  if (!event.ok) return event
  // The suite may have kept its results on the run meanwhile: the move is made on the run as it is.
  const run = (await pinnedRunOf(ctx, task)) ?? found.data.run
  const moved = await advance(ctx, task, {
    inputId: `complete:${attempt.attemptId}`,
    expectedRevision: run.revision,
    event: { ...event.data, ...(given.way ? { way: given.way } : {}) } as ReducerEvent,
  })
  if (!moved.ok) return bad(moved.message)
  await decisionHeard(ctx, task, moved.run.runId)
  const records = "records" in event.data ? (event.data.records ?? []) : []
  // The stage ends with or without its page; a stage that went back is redrawn later.
  const ended = stageGateHold(moved.run) !== null || event.data.type === "stage.completed"
  const page = await notedPage(ctx, task, ended ? stop : null)
  return ok({ run: moved.run, stage, records, ...(page?.words ? { page: page.words } : {}) })
}
