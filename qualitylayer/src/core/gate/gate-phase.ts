import { type Ctx, ok, type Result } from "../../ctx.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { standardSurface } from "../factory-runtime/stage-hold.ts"
import { shipStatePath } from "../ship/closing-record.ts"
import { standingOf } from "../task/factory-transition.ts"
import { verifyModeOf } from "../task/stages.ts"
import {
  appendEvent,
  patchReadme,
  readEvents,
  readmeFrontmatter,
  type Task,
} from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import {
  FINAL,
  type GateFile,
  gateStageConverged,
  openGate,
  PLAN_TARGET,
  readGate,
  writeGate,
} from "./gate-types.ts"
import { lockPath } from "./lock.ts"

/**
 * Expire an obsolete review through the same serialized writer as decisions. A final gate whose
 * decision is recorded is not obsolete: it stays for `settle` to apply.
 */
export async function invalidateGate(ctx: Ctx, task: Task): Promise<void> {
  await ctx.fs.withLock(lockPath(task), async () => {
    const gate = await readGate(ctx, task)
    if (gate?.target === FINAL && gate.decision !== "pending" && !gate.settled) return
    if (gate && !gate.settled) await writeGate(ctx, task, { ...gate, settled: true })
    await patchReadme(ctx, task, { gate: null })
  })
}

/**
 * Whether a follow-up reopened the task after this approval, which then covers an earlier version.
 * Version 15 left no mark on the gate: the task's events say it.
 */
export async function followedUp(ctx: Ctx, task: Task, gate: GateFile): Promise<boolean> {
  if (gate.reopened === true) return true
  const since = gate.decided ?? gate.opened
  return (await readEvents(ctx, task)).some(
    (event) => event.event === "follow_up" && Number(event.ts) >= since,
  )
}

/** The factory took the final approval and is at what comes after it, such as a staged pull request. */
async function pastFinalApproval(ctx: Ctx, task: Task): Promise<boolean> {
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  const { stage, gate } = standingOf(run)
  return stage !== undefined && (!standardSurface(stage) || gate?.kind === "publish")
}

/**
 * A decision still to be applied: saved and not settled, or an approval settled by a process that
 * stopped before the task moved. Null where a follow-up or a later stage of the factory took over.
 */
export async function pendingDecision(ctx: Ctx, task: Task): Promise<GateFile | null> {
  const gate = await readGate(ctx, task)
  if (gate === null || gate.decision === "pending") return null
  if (gate.settled !== true) return gate
  if (gate.decision !== "approved" || gateStageConverged(task, gate)) return null
  if (await followedUp(ctx, task, gate)) return null
  return gate.target === FINAL && (await pastFinalApproval(ctx, task)) ? null : gate
}

/**
 * Where the person's review stands, read live under the caller's lock: `review` while Verify's pass
 * stands and the page is theirs (mode `yours`), `recheck` while the agents check again (Verify in any
 * other mode, or a follow-up at Implement), otherwise the stage itself.
 */
export async function reviewPhase(ctx: Ctx, task: Task): Promise<"review" | "recheck" | string> {
  const stage = String((await readmeFrontmatter(ctx, task)).stage)
  if (stage === "implement") return "recheck"
  if (stage !== "verify") return stage
  return verifyModeOf(await readEvents(ctx, task), false) === "yours" ? "review" : "recheck"
}

/**
 * Whether the person's approval lands during a recheck: Verify rechecks by its record, or the
 * task's own sessions changed the code since the pass (`readVerifyMode`), so the approval claims
 * no pass.
 */
export async function approvalPhase(ctx: Ctx, task: Task): Promise<"review" | "recheck" | string> {
  const phase = await reviewPhase(ctx, task)
  if (phase !== "review") return phase
  return (await readVerifyMode(ctx, { ...task, stage: "verify" })) === "rechecking"
    ? "recheck"
    : phase
}

/**
 * The person's review is checked again: their comment, a moved base or the agent's recheck. The
 * look for the person's approval and the reopening are one step under the lock approvals are saved
 * under: an approval is found here and stands (null, nothing reopens), or it is saved on the review
 * the person saw (`record`). The task stays in Verify; the record says it reopened.
 */
export async function reopenVerify(ctx: Ctx, task: Task): Promise<Result<Task> | null> {
  return ctx.fs.withLock(lockPath(task), async () => {
    const gate = await readGate(ctx, task)
    if (gate?.target === FINAL && gate.decision === "approved" && !gate.settled) return null
    // Already rechecking: nothing to reopen (null means only "an approval is saved").
    if ((await reviewPhase(ctx, task)) !== "review") return ok(task)
    // The final gate stays open: the person's approval during the recheck saves (Max, 10 Nov).
    await appendEvent(ctx, task, { event: "verify_reopened", from: "verify", to: "verify" })
    return ok(task)
  })
}

/** The commit the checkout is on now; null when git cannot say. */
export async function headNow(ctx: Ctx, task: Pick<Task, "repoRoot">): Promise<string | null> {
  try {
    const head = await ctx.git.run(task.repoRoot, ["rev-parse", "HEAD"], { fresh: true })
    const sha = head.code === 0 ? head.stdout.trim() : ""
    return sha !== "" ? sha : null
  } catch {
    return null
  }
}

export function freshFinalContext(ctx: Ctx): Ctx {
  return {
    ...ctx,
    git: {
      commonDir: (cwd) => ctx.git.commonDir(cwd),
      topLevel: (cwd) => ctx.git.topLevel(cwd),
      run: (cwd, args, options) => ctx.git.run(cwd, args, { ...options, fresh: true }),
    },
  }
}

/**
 * The final review that was reopened for a recheck, while the agents check again: no gate is open
 * then, and the person's approval is still for this review.
 */
export async function recheckedReview(ctx: Ctx, task: Task): Promise<GateFile | null> {
  const gate = await readGate(ctx, task)
  if (gate?.target !== FINAL || gate.settled !== true || gate.decision !== "pending") return null
  return (await reviewPhase(ctx, task)) === "recheck" ? gate : null
}

/**
 * The gate a review question's answer goes to: the open one, or, for the approval question itself
 * (it names no item), the final Review `next` sent back for a recheck. The question was put to the
 * person while that Review was open, so their Approve on it is their approval of it, on the App's
 * card and in the agent's picker as on the header button. The caller still checks that the
 * question is this gate's own (its target, id and session).
 */
export async function answerableGate(
  ctx: Ctx,
  task: Task,
  question: { item?: string } | null,
): Promise<GateFile | null> {
  const open = await openGate(ctx, task)
  if (open !== null || question === null || question.item !== undefined) return open
  return recheckedReview(ctx, task)
}

/**
 * The final approval was applied and the agent has not run its ship step yet (the task's ship
 * state is not announced). The App's *Approve and open a pull request* applies it itself, so the
 * pull request uses the approved description; the agent's wait still tells the agent of it then.
 */
export async function finalApprovalUnheard(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  gate: GateFile | null,
): Promise<boolean> {
  if (gate?.target !== FINAL || gate.decision !== "approved" || gate.settled !== true) return false
  try {
    const state = JSON.parse(await ctx.fs.readFile(shipStatePath(task))) as { announced?: unknown }
    return state.announced !== true
  } catch {
    return false
  }
}

/**
 * The App settled an approved Plan gate (for example when starting the build right after approval)
 * before the planner session's `gate wait` heard it. Delivered once, then cleared.
 */
export function planApprovalUnheard(task: Pick<Task, "stage">, gate: GateFile | null): boolean {
  if (gate === null || task.stage !== "implement") return false
  if (gate.target !== PLAN_TARGET || gate.decision !== "approved") return false
  return gate.settled === true && gate.settledByApp === true
}

/**
 * The App served the open final gate to a page: Approve is on a screen from now on. Once per gate.
 * Never throws; the page that asked goes on whatever this finds.
 */
export async function markGateShown(ctx: Ctx, task: Task): Promise<void> {
  try {
    const seen = await readGate(ctx, task)
    if (seen === null || seen.target !== FINAL || seen.shown !== undefined) return
    await ctx.fs.withLock(lockPath(task), async () => {
      const gate = await readGate(ctx, task)
      if (gate === null || gate.target !== FINAL || gate.shown !== undefined) return
      if (gate.decision !== "pending" || gate.settled === true) return
      await writeGate(ctx, task, { ...gate, shown: ctx.clock.now() })
    })
  } catch {
    // A page never fails on this.
  }
}

/**
 * Where an approval typed in chat must come after to count: always from when the gate opened.
 * Both the App UI and the agent's own chat accept approvals interchangeably; the first recorded
 * decision wins atomically under the gate lock.
 */
export async function approvalFloor(_ctx: Ctx, _task: Task, gate: GateFile): Promise<number> {
  return gate.opened
}
