// Running a Plan's multi-reviewer panel across two rounds and settling its output.

import { join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { Reviewer } from "../agents/binary.ts"
import { recordReviewCost } from "../cost/reviews.ts"
import { REVIEWS_DIR } from "../docs/names.ts"
import { PANEL_REVIEW_KIND, recordDuration } from "../helper-history.ts"
import { reviewFindings } from "../task/items.ts"
import type { Task } from "../task/store.ts"
import { briefFor, secondRoundBrief } from "./cross-brief.ts"
import { REVIEW_EFFORT, reviewCommand } from "./cross-command.ts"
import { agentFolders, hardStopMs, reviewerBinary } from "./cross-env.ts"
import { namesOf } from "./cross-flags.ts"
import { handleOf } from "./cross-handles.ts"
import {
  type CrossReviewResult,
  failureReason,
  type Outcome,
  panelAnswerFile,
  runReviewer,
} from "./cross-runner.ts"
import { type ReviewRun, readRun, writeRun } from "./cross-runs.ts"
import {
  type CrossReviewStep,
  type ReviewSeat,
  retryStep,
  seatOf,
  workingAgentOf,
} from "./cross-step.ts"
import { answerOf } from "./events.ts"
import { planStandIn } from "./factory-planners.ts"
import { withoutLocalLinks } from "./local-links.ts"
import { mockupShots, shotPaths } from "./mockup-shots.ts"
import { type MemberAnswer, type PanelResult, type PanelSeat, runPanel, unreadOf } from "./panel.ts"
import type { PlanReviewInput } from "./plan-input.ts"
import { wakeReviewed } from "./review-wake.ts"

const verdictOf = (answer: string): string | null =>
  answer.match(/^(APPROVE|REVISE[^\n]*|BLOCK[^\n]*)/m)?.[1] ?? null

async function runPanelMember(
  ctx: Ctx,
  task: Task,
  member: ReviewSeat,
  round: 1 | 2,
  env: {
    findings?: string
    input?: PlanReviewInput
    hardStop: number
    roundEnds: Map<number, number>
    shots: readonly string[]
    folders: Record<string, string>
  },
): Promise<MemberAnswer> {
  const lastMessage = `${panelAnswerFile(task, member.by, round)}.last`
  const executable = await reviewerBinary(ctx, member.by)
  const started = ctx.clock.now()
  const ends = env.roundEnds.get(round) ?? started + env.hardStop
  env.roundEnds.set(round, ends)
  const left = ends - started
  const outcome: Outcome =
    executable === null
      ? { code: 127, stdout: [], stderr: `${member.name} is not on PATH`, timedOut: false }
      : left <= 0
        ? { code: 124, stdout: [], stderr: "", timedOut: true }
        : await runReviewer(
            task,
            reviewCommand(
              member.by,
              executable,
              member.model,
              task.repoRoot,
              lastMessage,
              round === 1 ? env.shots : [],
              member.effort,
            ),
            round === 1
              ? await briefFor(ctx, task, "plan", undefined, { input: env.input })
              : await secondRoundBrief(ctx, task, env.findings ?? "", env.input),
            left,
            () => {},
            member.by,
            env.folders,
            member.effort,
          )
  await recordReviewCost(
    ctx,
    task,
    {
      point: "plan",
      by: member.by,
      name: member.name,
      model: member.model,
      started,
      ended: ctx.clock.now(),
      seat: `${member.by}-${round}`,
    },
    outcome.stdout.join("\n"),
  )
  let answer = answerOf(member.by, outcome.stdout).trim()
  if (member.by === "codex" && (await ctx.fs.exists(lastMessage))) {
    answer = withoutLocalLinks((await ctx.fs.readFile(lastMessage)).trim())
    await ctx.fs.remove(lastMessage)
  }
  return {
    good: !outcome.timedOut && outcome.code === 0 && answer !== "",
    timedOut: outcome.timedOut,
    answer,
    reason: failureReason(member.name, outcome),
  }
}

async function settleEmptyPanel(
  ctx: Ctx,
  task: Task,
  spec: {
    step: CrossReviewStep
    run: ReviewRun
    result: Extract<PanelResult, { kind: "empty" }>
    runFallback: (step: CrossReviewStep) => Promise<Result<CrossReviewResult>>
  },
): Promise<Result<CrossReviewResult>> {
  const { step, run, result, runFallback } = spec
  const { panel: _seats, ...single } = step
  const fallback = result.timedOut ? single : await retryStep(ctx, task, single)
  const without = [...(run.without ?? []), ...unreadOf(result.members)]
  if (fallback.kind === "sonnet") return runFallback({ ...fallback, without })
  const lines = unreadOf(result.members)
    .map((line) => `- ${line}`)
    .join("\n")
  await ctx.fs.writeFile(
    step.file,
    `# Plan review by a panel: ${step.name}\n\nThe review did not complete: no reviewer answered.\n\n${lines}\n`,
  )
  const settled: ReviewRun = {
    ...run,
    state: result.timedOut ? "timed_out" : "failed",
    ended: ctx.clock.now(),
    panel: { round: 1, members: result.members },
    ...(result.timedOut ? {} : { reason: result.reason }),
  }
  await writeRun(ctx, task, settled)
  await wakeReviewed(ctx, task, settled, step.file)
  return ok({
    ...handleOf(task, settled),
    completed: false,
    timedOut: result.timedOut,
    verdict: null,
  })
}

async function settleAnsweredPanel(
  ctx: Ctx,
  task: Task,
  step: CrossReviewStep,
  run: ReviewRun,
  result: Extract<PanelResult, { kind: "single" | "panel" }>,
): Promise<Result<CrossReviewResult>> {
  let verdict: string | null
  let findings: number
  let updated = run
  if (result.kind === "single") {
    const seat = result.seat as ReviewSeat
    const unread = unreadOf(result.members)
    verdict = verdictOf(result.answer)
    findings = verdict === "APPROVE" ? 0 : reviewFindings(result.answer).length
    await ctx.fs.writeFile(
      step.file,
      `# Plan review by ${seat.name} (${seat.model} · ${seat.effort ?? REVIEW_EFFORT})\n\n${unread.join("; ")}. ${seat.name}'s review stands alone.\n\n${result.answer}\n`,
    )
    updated = {
      ...updated,
      by: seat.by,
      name: seat.name,
      model: seat.model,
      without: [...(updated.without ?? []), ...unread],
    }
  } else {
    verdict = result.verdict
    findings = result.findings
    updated = { ...updated, name: namesOf(result.members.filter((m) => m.round1 === "done")) }
    await ctx.fs.writeFile(step.file, result.text)
  }
  const { panel: _progress, ...base } = updated
  const settled: ReviewRun = {
    ...base,
    state: "done",
    ended: ctx.clock.now(),
    findings,
    ...(result.kind === "panel"
      ? { panel: { round: updated.panel?.round ?? 1, members: result.members } }
      : {}),
  }
  await writeRun(ctx, task, settled)
  if (result.kind === "panel" && settled.ended !== undefined)
    await recordDuration(ctx, PANEL_REVIEW_KIND, settled.ended - settled.started)
  await wakeReviewed(ctx, task, settled, step.file)
  return ok({ ...handleOf(task, settled), completed: true, timedOut: false, verdict })
}

/**
 * Run a Plan's review panel (the task's extra planners): both rounds, each member's answers kept,
 * and the merged list written as the Plan's one review file.
 */
export async function runPanelReview(
  ctx: Ctx,
  task: Task,
  spec: {
    step: CrossReviewStep
    seats: ReviewSeat[]
    input?: PlanReviewInput
    runFallback: (step: CrossReviewStep) => Promise<Result<CrossReviewResult>>
  },
): Promise<Result<CrossReviewResult>> {
  const { step, seats, input, runFallback } = spec
  await ctx.fs.mkdir(join(task.dir, REVIEWS_DIR))
  const hardStop = hardStopMs(ctx)
  const gateRun = await readRun(ctx, task, "plan")
  const why = step.why ?? gateRun?.why
  const without = step.without ?? gateRun?.without
  let run: ReviewRun = {
    point: "plan",
    by: step.by,
    name: step.name,
    model: step.model,
    state: "running",
    started: gateRun?.started ?? ctx.clock.now(),
    pid: process.pid,
    ...(input !== undefined ? { planInput: input.digest } : {}),
    ...(why !== undefined ? { why } : {}),
    ...(without !== undefined ? { without } : {}),
    panel: { round: 1, members: seats.map((seat) => ({ ...seat, round1: "running" as const })) },
  }
  await writeRun(ctx, task, run)
  let writing: Promise<void> = Promise.resolve()
  const folders = await agentFolders(ctx)
  const shots = shotPaths(await mockupShots(ctx, task))
  const roundEnds = new Map<number, number>()
  const result = await runPanel(
    seats,
    {
      run: (seat: PanelSeat, round, findings) =>
        runPanelMember(ctx, task, seat as ReviewSeat, round, {
          findings,
          input,
          hardStop,
          roundEnds,
          shots,
          folders,
        }),
      async standIn(seat) {
        const other = await planStandIn(ctx, task, seat.by as Reviewer)
        const working = await workingAgentOf(ctx, task)
        return other === null || other.agent === working ? null : seatOf(other)
      },
      async save(seat, round, text) {
        const heading = `# Plan review by ${seat.name} (${seat.model} · ${seat.effort ?? REVIEW_EFFORT}) · round ${round} of the panel`
        await ctx.fs.writeFile(panelAnswerFile(task, seat.by, round), `${heading}\n\n${text}\n`)
      },
      progress(state) {
        run = { ...run, panel: structuredClone(state), at: ctx.clock.now() }
        const snapshot = run
        writing = writing.then(() => writeRun(ctx, task, snapshot))
        return writing
      },
    },
    REVIEW_EFFORT,
  )
  await writing
  if (result.kind === "empty")
    return settleEmptyPanel(ctx, task, { step, run, result, runFallback })
  return settleAnsweredPanel(ctx, task, step, run, result)
}
