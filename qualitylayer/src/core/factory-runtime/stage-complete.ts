// `factory complete`: a factory's own stage ends. The agent says it is done; QualityLayer runs the
// stage's checks on the code as it is and reads the reviews its reviewers recorded, and the result
// decides where the run goes. The agent never supplies a result.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type {
  CandidateProofDigest,
  ComponentCheckRecord,
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../factory-contracts.ts"
import { type Missing, refused } from "../next/refusal.ts"
import { quotedBlock } from "../quoted.ts"
import { consumePendingWakes, readPendingWakes } from "../run/pending-wake.ts"
import { notedPage } from "../stop/reply.ts"
import { currentStop } from "../stop/stops.ts"
import { advance } from "../task/machine.ts"
import type { Task } from "../task/store.ts"
import { computeCandidateProofDigest } from "./candidate-digest.ts"
import { changedLine, foundBlock } from "./found-block.ts"
import type { ReducerEvent, SuiteFact } from "./reducer.ts"
import { stageGateHold, standardSurface } from "./stage-hold.ts"
import { outsideOpen } from "./stage-review-outside.ts"
import {
  keepOnAttempt,
  type ReviewStanding,
  reviewLabel,
  reviewRecord,
  stageChange,
  stageReviews,
} from "./stage-reviews.ts"
import { keepSuite, runStageSuite, suiteInputs, suiteOnRun } from "./stage-suite.ts"
import { pinnedRunOf } from "./stage-text.ts"

const bad = (message: string) => err({ code: "bad_args", message })

type At = { run: ResolvedFactoryRun; stage: FactoryStageDef; attempt: StageAttemptRecord }

/** The factory's own stage at work, named by its attempt. */
async function stageAtWork(ctx: Ctx, task: Task, attemptId?: string): Promise<Result<At>> {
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
        move: `qualitylayer factory complete --attempt ${attempt.attemptId}`,
      },
    ])
  if (standardSurface(stage))
    return bad("Use the task's Plan, build or Verify command for this stage.")
  return ok({ run, stage, attempt })
}

type StageResult = {
  records: ComponentCheckRecord[]
  candidate: CandidateProofDigest
  fact: SuiteFact
}

const goOn = (attemptId: string): Missing => ({
  what: "or go on without it, with the reason; the person sees it as not run",
  move: `qualitylayer factory complete --attempt ${attemptId} --not-run "<why>"`,
})

type StageSuiteRun = Awaited<ReturnType<typeof runStageSuite>>

function driftRefusal({ stage, attempt }: At, ran: StageSuiteRun) {
  return refused(
    [
      `The code changed while ${stage.displayName} ran, so its results cover neither version.`,
      quotedBlock(changedLine(ran.driftedFiles)),
    ]
      .filter(Boolean)
      .join("\n"),
    [
      {
        what: "the checks on the code as it is now",
        move: `qualitylayer factory complete --attempt ${attempt.attemptId}`,
      },
    ],
  )
}

function missedRefusal({ stage, attempt }: At, ran: StageSuiteRun) {
  return refused(
    `${stage.displayName}: ${ran.held.length} required ${ran.held.length === 1 ? "check" : "checks"} could not run.\n${foundBlock(ran.held)}`,
    [
      ...ran.held.map((record) => ({
        what: record.stepId,
        move: `make it run, then qualitylayer factory complete --attempt ${attempt.attemptId}`,
      })),
      goOn(attempt.attemptId),
    ],
  )
}

/** Why the suite's results do not complete the stage, once they are kept; null when they do. */
async function suiteHold(ctx: Ctx, task: Task, at: At, ran: StageSuiteRun) {
  const drifted = ran.treeDrifted && ran.fact !== "suite.failed"
  if (!drifted && ran.held.length === 0) return null
  const saved = await keepSuite(ctx, task, at.attempt.attemptId, ran)
  if (!saved.ok) return saved
  return drifted ? driftRefusal(at, ran) : missedRefusal(at, ran)
}

/** The suite's result, or the refusal that names what holds the stage. */
async function suiteResult(
  ctx: Ctx,
  task: Task,
  at: At,
  notRun: string | undefined,
): Promise<Result<StageResult>> {
  const { run, stage } = at
  const candidate = await computeCandidateProofDigest(ctx, task.repoRoot)
  if (!stage.suite) return ok({ records: [], candidate, fact: "suite.passed" })
  // Results that stand on this very code are not run twice; a red or held one is.
  const inputs = await suiteInputs(ctx, task, run, stage)
  const on = { digest: candidate.combinedDigest, inputs }
  const { suite: kept } = await suiteOnRun(task, run, stage, on)
  if (kept && kept.fact !== "suite.failed" && kept.held.length === 0)
    return ok({ records: kept.records, candidate, fact: kept.fact })
  const ran = await runStageSuite(ctx, task, { run, stage, change: await stageChange(ctx, task) })
  if (notRun === undefined) {
    const hold = await suiteHold(ctx, task, at, ran)
    if (hold !== null) return hold
  }
  const why = notRun?.trim()
  const held = new Set(ran.held.map((record) => record.stepId))
  const records = ran.records.map((record) =>
    why && held.has(record.stepId)
      ? { ...record, reason: `${record.reason ?? "Not run."} The agent went on: ${why}` }
      : record,
  )
  return ok({ records, candidate: ran.candidate, fact: ran.fact })
}

/** The stage's reviews as records, or the refusal that names the ones without a verdict. */
async function reviewResults(
  ctx: Ctx,
  task: Task,
  at: At,
  digest: string,
): Promise<Result<ReviewStanding[]>> {
  const { run, stage, attempt } = at
  const { files } = await stageChange(ctx, task)
  const reviews = stageReviews(run, task, stage, attempt, { files, digest })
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
              ? "let it finish; if it stopped, qualitylayer verify judge hands it out again"
              : "qualitylayer verify judge",
        },
    ),
  )
}

/** An optional review nobody finished is recorded as not run; a settled one keeps its record. */
function reviewRecords(reviews: readonly ReviewStanding[], digest: string): ComponentCheckRecord[] {
  return reviews.map(
    ({ review, record }) =>
      record ?? { ...reviewRecord(review, digest), reason: "Its reviewer recorded no verdict." },
  )
}

function eventOf(attemptId: string, suite: StageResult, reviews: ReviewStanding[]) {
  const { candidate, fact } = suite
  const read = reviewRecords(reviews, candidate.combinedDigest)
  const records = [...suite.records, ...read]
  if (reviews.length === 0)
    return { type: "suite.completed" as const, attemptId, candidate, records, fact }
  const required = new Set(reviews.filter((r) => r.review.required).map((r) => r.review.id))
  return {
    type: "reviews.completed" as const,
    attemptId,
    candidate,
    records,
    blocking: read.some((record) => record.outcome === "failed" && required.has(record.stepId)),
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

/** The stage's result as the reducer's event, or what still holds the stage. */
async function resultEvent(
  ctx: Ctx,
  task: Task,
  at: At,
  notRun: string | undefined,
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
  const suite = await suiteResult(ctx, task, at, notRun)
  if (!suite.ok) return suite
  if (suite.data.fact === "suite.failed") return ok(eventOf(attempt.attemptId, suite.data, []))
  const reviews = await reviewResults(ctx, task, at, suite.data.candidate.combinedDigest)
  if (!reviews.ok) {
    await keepSuite(ctx, task, attempt.attemptId, suite.data)
    return reviews
  }
  return behindGate(ctx, task, at, eventOf(attempt.attemptId, suite.data, reviews.data))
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
  given: { attemptId?: string; notRun?: string; output?: string },
): Promise<Result<CompletedStage>> {
  const found = await stageAtWork(ctx, task, given.attemptId)
  if (!found.ok) return found
  const { stage, attempt } = found.data
  if (given.output) {
    const kept = await keepOnAttempt(ctx, task, attempt.attemptId, { output: given.output })
    if (!kept.ok) return kept
  }
  const stop = await currentStop(ctx, task)
  const event = await resultEvent(ctx, task, found.data, given.notRun)
  if (!event.ok) return event
  // The suite may have kept its results on the run meanwhile: the move is made on the run as it is.
  const run = (await pinnedRunOf(ctx, task)) ?? found.data.run
  const moved = await advance(ctx, task, {
    inputId: `complete:${attempt.attemptId}`,
    expectedRevision: run.revision,
    event: event.data,
  })
  if (!moved.ok) return bad(moved.message)
  await decisionHeard(ctx, task, moved.run.runId)
  const records = "records" in event.data ? (event.data.records ?? []) : []
  // The stage ends with or without its page; a stage that went back is redrawn later.
  const ended = stageGateHold(moved.run) !== null || event.data.type === "stage.completed"
  const page = await notedPage(ctx, task, ended ? stop : null)
  return ok({ run: moved.run, stage, records, ...(page?.words ? { page: page.words } : {}) })
}
