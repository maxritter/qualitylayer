// What a stage's check suite says when the stage is completed: its result, or the refusal that names
// what holds the stage and the way on.

import type { Ctx, Result } from "../../ctx.ts"
import { ok } from "../../ctx.ts"
import type {
  CandidateProofDigest,
  ComponentCheckRecord,
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../factory-contracts.ts"
import { leftNow } from "../done/left-open.ts"
import { besideDigest } from "../git/beside.ts"
import { type Missing, refused } from "../next/refusal.ts"
import { quotedBlock } from "../quoted.ts"
import type { Task } from "../task/store.ts"
import { taskCandidate } from "./candidate-digest.ts"
import { changedLine, foundBlock } from "./found-block.ts"
import type { SuiteFact } from "./reducer.ts"
import { settledCheck } from "./settled.ts"
import { stageChange } from "./stage-reviews.ts"
import { keepSuite, runStageSuite, suiteInputs, suiteOnRun } from "./stage-suite.ts"

export type At = { run: ResolvedFactoryRun; stage: FactoryStageDef; attempt: StageAttemptRecord }

export type StageResult = {
  records: ComponentCheckRecord[]
  candidate: CandidateProofDigest
  fact: SuiteFact
}

const goOn = (attemptId: string): Missing => ({
  what: "or go on without it, with the reason; the person sees it as not run",
  move: `qualitylayer done --attempt ${attemptId} --not-run "<why>"`,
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
        move: `qualitylayer done --attempt ${attempt.attemptId}`,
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
        move: `make it run, then qualitylayer done --attempt ${attempt.attemptId}`,
      })),
      goOn(attempt.attemptId),
    ],
  )
}

/** Red required checks of a stage that names no way for a red one: they hold it until they pass. */
function redHere(
  { run, stage }: At,
  records: readonly ComponentCheckRecord[],
  left: ReadonlyMap<unknown, unknown>,
) {
  if (stage.to.some((edge) => edge.fact === "suite.failed")) return []
  const steps = run.pinnedSpec.suites[stage.suite ?? ""]?.steps ?? []
  const holds = new Set(
    steps.filter((s) => s.required && s.onFail === "loop-to-implement").map(({ id }) => id),
  )
  return records.filter(
    (record) =>
      record.outcome === "failed" && holds.has(record.stepId) && !settledCheck(record, left),
  )
}

function redRefusal({ stage, attempt }: At, red: readonly ComponentCheckRecord[]) {
  const again = `qualitylayer done --attempt ${attempt.attemptId}`
  return refused(`${stage.displayName} is not done: ${red.length} failed.\n${foundBlock(red)}`, [
    { what: red.map(({ stepId }) => stepId).join(", "), move: `fix it, then ${again}` },
    {
      what: "or go on with it red, with the reason; it stays recorded as failed",
      move: `${again} --not-run "<why>"`,
    },
  ])
}

/** Why the suite's results do not complete the stage, once they are kept; null when they do. */
async function suiteHold(ctx: Ctx, task: Task, at: At, ran: StageSuiteRun) {
  const drifted = ran.treeDrifted && ran.fact !== "suite.failed"
  const red = redHere(at, ran.records, await leftNow(ctx, task))
  if (!drifted && ran.held.length + red.length === 0) return null
  const saved = await keepSuite(ctx, task, at.attempt.attemptId, ran)
  if (!saved.ok) return saved
  if (drifted) return driftRefusal(at, ran)
  return red.length > 0 ? redRefusal(at, red) : missedRefusal(at, ran)
}

/** The suite's result, or the refusal that names what holds the stage. */
export async function suiteResult(
  ctx: Ctx,
  task: Task,
  at: At,
  notRun: string | undefined,
): Promise<Result<StageResult>> {
  const { run, stage } = at
  const { digest: candidate } = await taskCandidate(ctx, task)
  if (!stage.suite) return ok({ records: [], candidate, fact: "suite.passed" })
  // Results that stand on this very checkout are not run twice; a red or held one is.
  const inputs = await suiteInputs(ctx, task, run, stage)
  const on = { digest: candidate.combinedDigest, inputs, beside: await besideDigest(ctx, task) }
  const { suite: kept } = await suiteOnRun(ctx, task, at, on)
  if (kept && kept.fact !== "suite.failed" && kept.held.length === 0)
    return ok({ records: kept.records, candidate, fact: kept.fact })
  const ran = await runStageSuite(ctx, task, { run, stage, change: await stageChange(ctx, task) })
  if (notRun === undefined) {
    const hold = await suiteHold(ctx, task, at, ran)
    if (hold !== null) return hold
  }
  const why = notRun?.trim()
  const held = new Set(
    [...ran.held, ...redHere(at, ran.records, await leftNow(ctx, task))].map(
      ({ stepId }) => stepId,
    ),
  )
  const records = ran.records.map((record) =>
    why && held.has(record.stepId)
      ? { ...record, reason: `${record.reason ?? `${record.summary}.`} The agent went on: ${why}` }
      : record,
  )
  return ok({ records, candidate: ran.candidate, fact: ran.fact })
}
