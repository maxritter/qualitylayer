// An independent review by the other agent, the second opinion: Claude Code
// reviews Codex's work and Codex reviews Claude Code's, of the Plan and of the
// built change, when the user switched it on (it is off by default).
// Opening the gate that stands in front of a point starts the reviewer itself,
// detached, headless and read-only, on the model from the settings and at high
// effort. It keeps its state and its answer beside the plan, so the user reads
// and comments meanwhile and the working agent folds the findings in when they
// arrive. No second session has to be open.

import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { Reviewer } from "../agents/binary.ts"
import { recordReviewCost } from "../cost/reviews.ts"
import { REVIEWS_DIR } from "../docs/names.ts"
import { type BuildPlace, buildPlace } from "../git/build-place.ts"
import { recordDuration, reviewKind } from "../helper-history.ts"
import { reviewFindings } from "../task/items.ts"
import type { Task } from "../task/store.ts"
import { briefFor } from "./cross-brief.ts"
import { reviewCommand } from "./cross-command.ts"
import { agentFolders, hardStopMs, pointFor, reviewerBinary, reviewWorkerEnv } from "./cross-env.ts"
import { decidedStepOf } from "./cross-flags.ts"
import {
  couldNotRunLead,
  handleOf,
  lockReason,
  PLAN_REVIEW_HANDOFF,
  planReviewWork,
  type ReviewHandle,
  reasonOf,
  reviewerOf,
  unanimousKeptLine,
} from "./cross-handles.ts"
import { runPanelReview } from "./cross-panel-run.ts"
import { formatSingleBody } from "./cross-report.ts"
import {
  type Attempt,
  brokeRule,
  type CrossReviewResult,
  failureReason,
  type Outcome,
  runReviewer,
  secondStep,
} from "./cross-runner.ts"
import { type ReviewRun, readRun, reviewRuns, startReview, writeRun } from "./cross-runs.ts"
import {
  type CrossReviewStep,
  crossReviewStep,
  isStagePoint,
  type ReviewPoint,
  reviewFile,
  whyNoReview,
} from "./cross-step.ts"
import { answerOf, progressOf } from "./events.ts"
import { withoutLocalLinks } from "./local-links.ts"
import { mockupShots, shotPaths } from "./mockup-shots.ts"
import { notRead } from "./panel.ts"
import { firstRound } from "./panel-parse.ts"
import { capturePlanReviewInput, type PlanReviewInput } from "./plan-input.ts"
import { wakeReviewed } from "./review-wake.ts"
import { installedAgents } from "./vendors.ts"

export type { CrossReviewResult, CrossReviewStep, Outcome, ReviewHandle, ReviewPoint }
export {
  agentFolders,
  briefFor,
  brokeRule,
  couldNotRunLead,
  crossReviewStep,
  decidedStepOf,
  handleOf,
  hardStopMs,
  installedAgents,
  lockReason,
  PLAN_REVIEW_HANDOFF,
  planReviewWork,
  pointFor,
  readRun,
  reasonOf,
  reviewCommand,
  reviewerBinary,
  reviewerOf,
  reviewFile,
  reviewRuns,
  reviewWorkerEnv,
  runReviewer,
  startReview,
  unanimousKeptLine,
}

function makeThrottledProgress(
  ctx: Ctx,
  task: Task,
  by: Reviewer,
  getRun: () => ReviewRun,
  setRun: (next: ReviewRun) => void,
) {
  let latest: string | null = null
  let lastWrite = 0
  let flushing: ReturnType<typeof setTimeout> | null = null
  let writing: Promise<void> = Promise.resolve()
  const flush = () => {
    flushing = null
    if (latest === null) return
    lastWrite = ctx.clock.now()
    const next = { ...getRun(), line: latest, at: lastWrite }
    setRun(next)
    latest = null
    writing = writing.then(() => writeRun(ctx, task, next))
  }
  const seen = (raw: string) => {
    const line = progressOf(by, raw)
    if (line === null) return
    latest = line
    const wait = lastWrite + 1000 - ctx.clock.now()
    if (wait <= 0) flush()
    else if (flushing === null) flushing = setTimeout(flush, wait)
  }
  const stop = async () => {
    if (flushing !== null) clearTimeout(flushing)
    await writing
  }
  return { seen, stop }
}

/** Why an answer is no review: its own reader refuses it, or it holds neither a verdict nor a finding. */
async function refusedAnswer(step: CrossReviewStep, answer: string): Promise<string | null> {
  if (step.take !== undefined) return step.take(answer)
  const read = firstRound(answer).verdict !== null || reviewFindings(answer).length > 0
  return read ? null : `${step.name} gave neither a verdict nor a finding`
}

async function runSingleAttempt(
  ctx: Ctx,
  task: Task,
  point: ReviewPoint,
  spec: {
    step: CrossReviewStep
    executable: string | null
    started: number
    hardStop: number
    input?: PlanReviewInput
    getRun: () => ReviewRun
    setRun: (next: ReviewRun) => void
  },
): Promise<Attempt> {
  const { step, executable, started, hardStop, input, getRun, setRun } = spec
  const lastMessage = `${step.file}.last`
  const progress = makeThrottledProgress(ctx, task, step.by, getRun, setRun)
  const outcome: Outcome =
    executable === null
      ? { code: 127, stdout: [], stderr: `${step.name} is not on PATH`, timedOut: false }
      : await runReviewer(
          task,
          reviewCommand(
            step.by,
            executable,
            step.model,
            task.repoRoot,
            lastMessage,
            point === "plan" ? shotPaths(await mockupShots(ctx, task)) : [],
            step.effort,
          ),
          isStagePoint(point)
            ? (step.brief ?? "")
            : await briefFor(ctx, task, point, step.kind, { input }),
          hardStop,
          progress.seen,
          step.by,
          await agentFolders(ctx),
          step.effort,
        )
  await recordReviewCost(
    ctx,
    task,
    {
      ...(isStagePoint(point) ? { point: "stage" as const, seat: point } : { point }),
      by: step.by,
      name: step.name,
      model: step.model,
      started,
      ended: ctx.clock.now(),
    },
    outcome.stdout.join("\n"),
  )
  await progress.stop()
  let answer = answerOf(step.by, outcome.stdout).trim()
  if (step.by === "codex" && (await ctx.fs.exists(lastMessage))) {
    answer = withoutLocalLinks((await ctx.fs.readFile(lastMessage)).trim())
    await ctx.fs.remove(lastMessage)
  }
  const answered = !outcome.timedOut && outcome.code === 0 && answer !== ""
  const refused = answered ? await refusedAnswer(step, answer) : null
  const good = answered && refused === null
  return { step, outcome, answer, good, reason: refused ?? failureReason(step.name, outcome) }
}

async function settleSingleReview(
  ctx: Ctx,
  task: Task,
  spec: {
    point: ReviewPoint
    run: ReviewRun
    attempts: readonly Attempt[]
    hardStop: number
  },
): Promise<Result<CrossReviewResult>> {
  const { point, run, attempts, hardStop } = spec
  const last = attempts[attempts.length - 1] as Attempt
  const { step, outcome, answer, good } = last
  const { heading, body, verdict } = formatSingleBody(point, attempts, hardStop)
  await ctx.fs.writeFile(step.file, `${heading}\n\n${body}\n`)
  const causes = [...new Set(attempts.map((a) => a.reason))]
  const reason =
    causes.length === 1 && attempts.length > 1
      ? `${causes[0]} (tried twice)`
      : causes.join("; then ")
  const settled: ReviewRun = {
    ...run,
    state: outcome.timedOut ? "timed_out" : good ? "done" : "failed",
    ended: ctx.clock.now(),
    ...(good ? { findings: verdict === "APPROVE" ? 0 : reviewFindings(answer).length } : {}),
    ...(!good && !outcome.timedOut ? { reason } : {}),
  }
  await writeRun(ctx, task, settled)
  if (settled.state === "done" && settled.ended !== undefined) {
    await recordDuration(
      ctx,
      reviewKind(isStagePoint(point) ? "stage" : point, step.by),
      settled.ended - settled.started,
    )
  }
  await wakeReviewed(ctx, task, settled, step.file)
  return ok({ ...handleOf(task, settled), completed: good, timedOut: outcome.timedOut, verdict })
}

function buildRunningRecord(
  point: ReviewPoint,
  step: CrossReviewStep,
  started: number,
  why: string | undefined,
  read: { input?: PlanReviewInput; place?: BuildPlace; without?: string[] },
): ReviewRun {
  const { input, place, without } = read
  return {
    point,
    by: step.by,
    name: step.name,
    model: step.model,
    state: "running",
    started,
    pid: process.pid,
    ...(place !== undefined ? { place } : {}),
    ...(input !== undefined ? { planInput: input.digest } : {}),
    ...(step.kind !== undefined ? { kind: step.kind } : {}),
    ...(why !== undefined ? { why } : {}),
    ...(without !== undefined ? { without } : {}),
  }
}

async function runCrossReviewWithInput(
  ctx: Ctx,
  task: Task,
  point: ReviewPoint,
  decided: CrossReviewStep | null,
  input?: PlanReviewInput,
): Promise<Result<CrossReviewResult>> {
  const first = decided ?? (await crossReviewStep(ctx, task, point))
  if (first === null) {
    return err({
      code: "bad_args",
      message:
        `no review by the other agent is set for ${point}: it runs when the Plan is risky or the ` +
        `task asks for it, with another agent installed and signed in; the App sets it under ` +
        `Factories › Standard › Second opinion (${await whyNoReview(ctx, task, point)})`,
    })
  }
  if (first.panel !== undefined && first.panel.length >= 2) {
    return runPanelReview(ctx, task, {
      step: first,
      seats: first.panel,
      input,
      runFallback: (fallback) => runCrossReviewWithInput(ctx, task, "plan", fallback, input),
    })
  }
  const binary = await reviewerBinary(ctx, first.by)
  if (binary === null) return err({ code: "bad_args", message: `${first.name} is not on PATH` })
  await ctx.fs.mkdir(join(task.dir, REVIEWS_DIR))
  const hardStop = hardStopMs(ctx)
  const gateRun = await readRun(ctx, task, point)
  const place = point === "verify" ? await buildPlace(ctx, task) : undefined
  const without = first.without ?? gateRun?.without
  let run = buildRunningRecord(
    point,
    first,
    gateRun?.started ?? ctx.clock.now(),
    first.why ?? gateRun?.why,
    { input, place, without },
  )
  await writeRun(ctx, task, run)
  const getRun = () => run
  const setRun = (next: ReviewRun) => {
    run = next
  }
  const attempts: Attempt[] = [
    await runSingleAttempt(ctx, task, point, {
      step: first,
      executable: binary,
      started: run.started,
      hardStop,
      input,
      getRun,
      setRun,
    }),
  ]
  const again = await secondStep(ctx, task, first, attempts[0] as Attempt)
  if (again !== null) {
    const step = again
    const fallbackWhy =
      again.by !== first.by
        ? `${first.name} could not run (${(attempts[0] as Attempt).reason}); ${step.name} reviewed it instead`
        : step.why
    const reason = (attempts[0] as Attempt).reason
    const unread =
      again.by === first.by
        ? without
        : [
            ...(without ?? []),
            `${notRead(first.name, false, reason)}, so ${step.name} read it instead`,
          ]
    run = buildRunningRecord(point, step, run.started, fallbackWhy, {
      input,
      place,
      without: unread,
    })
    await writeRun(ctx, task, run)
    attempts.push(
      await runSingleAttempt(ctx, task, point, {
        step,
        executable: await reviewerBinary(ctx, step.by),
        started: ctx.clock.now(),
        hardStop,
        input,
        getRun,
        setRun,
      }),
    )
  }
  return settleSingleReview(ctx, task, { point, run, attempts, hardStop })
}

/** Run the other agent's review now and write it beside the plan. */
export async function runCrossReview(
  ctx: Ctx,
  task: Task,
  point: ReviewPoint,
  /** The review the gate that started this worker decided on; none when a person runs the command. */
  decided: CrossReviewStep | null = null,
): Promise<Result<CrossReviewResult>> {
  const input = point === "plan" ? await capturePlanReviewInput(ctx, task) : undefined
  try {
    return await runCrossReviewWithInput(ctx, task, point, decided, input)
  } finally {
    await input?.close()
  }
}
