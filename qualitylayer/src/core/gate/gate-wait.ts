import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { leftWords, soFarWords, timeLeft } from "../estimate.ts"
import { runningNow } from "../helpers.ts"
import { FRESH_COMMENTS_THEN_DO, takePlanningComments } from "../planning-comments.ts"
import { PLAN_REVIEW_HANDOFF, planReviewWork } from "../review/cross.ts"
import { appendEvent, type Task } from "../task/store.ts"
import { REVIEW_QUESTIONS_THEN_DO, takeReviewQuestions } from "./comments.ts"
import { lateAnswerMove } from "./gate-late.ts"
import { finalApprovalUnheard, planApprovalUnheard } from "./gate-phase.ts"
import { settle } from "./gate-settle.ts"
import { FINAL, type GateFile, type GateOutcome, PLAN_TARGET, readGate } from "./gate-types.ts"

/** One wait call blocks at most this long: under every agent's command timeout. */
const SLICE_MS = 100_000
/** After this, waiting stops and the decision is picked up by the next `qualitylayer`. */
const TOTAL_CAP_MS = 30 * 60_000
/** While a helper runs, a foreground wait returns this often with a status line; tests shorten it. */
const STATUS_MS = 60_000

/** How long one wait blocks; a test that waits for it to run out shortens it. */
export function sliceMs(ctx: Ctx): number {
  const override = Number(ctx.env.get("QUALITYLAYER_GATE_SLICE_MS"))
  return Number.isFinite(override) && override > 0 ? override : SLICE_MS
}

function statusIntervalMs(ctx: Ctx): number {
  const override = Number(ctx.env.get("QUALITYLAYER_STATUS_INTERVAL_MS"))
  return Number.isFinite(override) && override > 0 ? override : STATUS_MS
}

const statusPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "gate-status.json")

/**
 * The one line for the user while something runs beside the open gate, or null when nothing does
 * or when it is the line the last wait already handed over.
 */
async function statusLine(ctx: Ctx, task: Task, now: number): Promise<string | null> {
  const running = await runningNow(ctx, task)
  if (running.length === 0) return null
  const helpers = running.filter((r) => r.kind === "helper")
  const rows = [
    ...running
      .filter((r) => r.kind === "review")
      .map((r) => ({ name: r.label ?? "Review", row: r })),
    ...(helpers[0] !== undefined
      ? [{ name: helpers.length === 1 ? "A helper" : `${helpers.length} helpers`, row: helpers[0] }]
      : []),
  ]
  const parts = rows.map(({ name, row }) => {
    if (row.started === null) return `${name} still running`
    const elapsed = now - row.started
    return `${name} still running, ${soFarWords(elapsed)}, ${leftWords(timeLeft(row.typical, elapsed))}`
  })
  let last: string | null = null
  try {
    const file = JSON.parse(await ctx.fs.readFile(statusPath(task))) as { line?: string }
    last = file.line ?? null
  } catch {
    // nothing handed over yet
  }
  const line = `${parts.join(". ")}.`
  if (line === last) return null
  await ctx.fs.atomicWrite(statusPath(task), `${JSON.stringify({ line, at: now })}\n`)
  return line
}

/**
 * The Plan's open gate while its review or a late answer holds Approve: the reviewers' work is in
 * (`review-ready`), or a late answer waits to be folded in; null while nothing is for the agent.
 */
export async function pollGatePlanState(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
): Promise<Result<GateOutcome> | null> {
  if (gate.target === PLAN_TARGET && gate.waitsFor === "plan") {
    const work = await planReviewWork(ctx, task)
    if (work !== null) {
      return ok({
        decision: "review-ready",
        file: work.file,
        then_do: `${PLAN_REVIEW_HANDOFF} Run qualitylayer next for the planner handoff.`,
      })
    }
  }
  if (gate.target === PLAN_TARGET && gate.waitsFor === undefined) {
    const folding = await lateAnswerMove(ctx, task)
    if (folding !== null) {
      return ok({
        decision: "pending",
        again: true,
        gate: "open",
        status: folding.message,
        then_do: folding.then_do,
      })
    }
  }
  return null
}

async function pollGateComments(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
): Promise<Result<GateOutcome> | null> {
  if (gate.target === FINAL) {
    const asked = await takeReviewQuestions(ctx, task)
    if (asked.length > 0) {
      return ok({
        decision: "comments",
        comments: asked,
        then_do: `${REVIEW_QUESTIONS_THEN_DO} Then run \`qualitylayer next\`.`,
      })
    }
    return null
  }
  const fresh = await takePlanningComments(ctx, task)
  if (fresh.length > 0) {
    return ok({
      decision: "comments",
      comments: fresh,
      then_do: `${FRESH_COMMENTS_THEN_DO} Then run \`qualitylayer next\`.`,
    })
  }
  return null
}

async function pollGateDecision(
  ctx: Ctx,
  task: Task,
): Promise<{ result: Result<GateOutcome> } | { gate: GateFile }> {
  const gate = await readGate(ctx, task)
  if (gate === null)
    return { result: err({ code: "no_gate", message: "the gate disappeared while waiting" }) }
  if (gate.settled === true && gate.decision === "pending") {
    return {
      result: err({
        code: "no_gate",
        message: "the approval expired while waiting; run qualitylayer next",
      }),
    }
  }
  if (gate.decision !== "pending") return { result: await settle(ctx, task, gate) }
  return { gate }
}

type WaitClock = {
  sliceStart: number
  interval: number
  statusDue: number
  untilDecided: boolean
}

async function pollGateDeadlines(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  clock: WaitClock,
): Promise<Result<GateOutcome> | null> {
  const now = ctx.clock.now()
  if (now - clock.sliceStart >= TOTAL_CAP_MS) {
    await appendEvent(ctx, task, { event: "gate_timeout", target: gate.target })
    return ok({ decision: "timeout", resume: "qualitylayer" })
  }
  if (!clock.untilDecided && now >= clock.statusDue) {
    clock.statusDue = now + clock.interval
    const status = await statusLine(ctx, task, now)
    if (status !== null) {
      return ok({
        decision: "pending",
        again: true,
        status,
        gate: "open",
        then_do:
          "The gate is still open. Run `qualitylayer gate wait --json` again to keep waiting. Do not approve for the person.",
      })
    }
  }
  if (!clock.untilDecided && now - clock.sliceStart >= sliceMs(ctx))
    return ok({ decision: "pending", again: true })
  return null
}

/**
 * Block for the reviewer's decision. By default in slices (`pending` with
 * `again`), so a foreground wait keeps the agent's turn short; `untilDecided`
 * holds until the decision or the total cap, for an agent that waits in the
 * background and is woken when the command ends.
 */
export async function wait(
  ctx: Ctx,
  task: Task,
  options: {
    untilDecided?: boolean
  } = {},
): Promise<Result<GateOutcome>> {
  const first = await readGate(ctx, task)
  if (
    first !== null &&
    ((await finalApprovalUnheard(ctx, task, first)) || planApprovalUnheard(task, first))
  )
    return settle(ctx, task, first)
  if (first === null || first.settled === true)
    return err({ code: "no_gate", message: "nothing is open for approval on this task" })
  const sliceStart = ctx.clock.now()
  const interval = statusIntervalMs(ctx)
  const clock: WaitClock = {
    sliceStart,
    interval,
    statusDue: sliceStart + interval,
    untilDecided: options.untilDecided === true,
  }
  const state = await pollGateDecision(ctx, task)
  if ("result" in state) return state.result
  return (
    (await pollGatePlanState(ctx, task, state.gate)) ??
    (await pollGateComments(ctx, task, state.gate)) ??
    (await pollGateDeadlines(ctx, task, state.gate, clock)) ??
    ok({ decision: "pending", again: true })
  )
}
