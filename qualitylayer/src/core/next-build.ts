// What stands before a build or a review goes on: a decision not applied yet, a Plan not approved, and
// a build that lives in another checkout.

import { type Ctx, ok, type Result } from "../ctx.ts"
import { buildStarted } from "./done/build.ts"
import { factoryStageCompass } from "./factory-runtime/stage-compass.ts"
import {
  FINAL,
  type GateFile,
  type GateOutcome,
  invalidateGate,
  pendingDecision,
  readGate,
  reopenVerify,
  settle,
} from "./gate/gate.ts"
import { readBuildLead } from "./next/build-lead.ts"
import { actionable, refused } from "./next/refusal.ts"
import { BUILD_STAGES } from "./next/shared.ts"
import { taskOf } from "./next.ts"
import type { RepoRef } from "./paths.ts"
import { closingReadyPath, shipStatePath } from "./ship/closing-record.ts"
import { isArchived } from "./task/archive.ts"
import { sessionKey } from "./task/binding.ts"
import { reconcilePickerCompletions } from "./task/picker-completion.ts"
import { isCurrentLayout, listTasks, loadTask, readSession, type Task } from "./task/store.ts"

function hasUnsettledPlanApproval(gate: GateFile | null): boolean {
  return (
    gate !== null && gate.target !== FINAL && gate.decision === "approved" && gate.settled !== true
  )
}

/** Whether the person approved this task's Plan: applied already, or decided and not applied yet. */
async function planApproved(ctx: Ctx, task: Task): Promise<boolean> {
  if (task.stage === "plan") return hasUnsettledPlanApproval(await readGate(ctx, task))
  // A factory's own stage before its Plan (Bugfix's Reproduce) is kept as `implement` too.
  return task.stage === "implement" && (await factoryStageCompass(ctx, task)) === null
}

/** An approved Plan whose build no session but `mine` leads. */
export async function waitsForBuild(ctx: Ctx, task: Task, mine: string | null): Promise<boolean> {
  if (!isCurrentLayout(task) || (await isArchived(ctx, task))) return false
  if (!(await planApproved(ctx, task))) return false
  const lead = await readBuildLead(ctx, task)
  return lead === null || lead.session === mine
}

/**
 * The task `build start` without a task name builds: the one approved Plan whose build no other
 * session leads; several are listed, each with the command that builds it.
 */
export async function approvedPlan(ctx: Ctx, repo: RepoRef): Promise<Result<Task>> {
  if ((ctx.env.get("QUALITYLAYER_TASK") ?? "") !== "") return taskOf(ctx, repo)
  const mine = sessionKey(ctx.env)
  const waiting: Task[] = []
  for (const task of await listTasks(ctx, repo)) {
    if (await waitsForBuild(ctx, task, mine)) waiting.push(task)
  }
  const [only] = waiting
  if (waiting.length === 1 && only !== undefined) return ok(only)
  if (waiting.length > 1) {
    return refused(
      `${waiting.length} approved Plans wait for their build.`,
      waiting.map((task) => ({
        what: task.title,
        move: `qualitylayer task takeover ${task.slug}`,
      })),
    )
  }
  return taskOf(ctx, repo)
}

/**
 * A recorded decision that cannot be applied. A final approval whose reviewed papers moved is set
 * aside and the review reopened, so the agents recheck and the person approves again.
 */
async function settledRefusal(
  ctx: Ctx,
  task: Task,
  decided: GateFile,
  settled: Extract<Result<GateOutcome>, { ok: false }>,
): Promise<Result<never>> {
  if (decided.target === FINAL && settled.error.code === "validation_failed") {
    await invalidateGate(ctx, task)
    await ctx.fs.remove(closingReadyPath(task))
    await ctx.fs.remove(shipStatePath(task))
    await reopenVerify(ctx, task)
    return refused("The approved review's papers moved since the approval; the review reopens.", [
      { what: "the change checked again", move: "qualitylayer done" },
    ])
  }
  return { ok: false, error: actionable(settled.error) }
}

/** A decision recorded but not applied yet (the App, a timeout, or a native picker), applied once, here. */
export async function applyDecision(
  ctx: Ctx,
  task: Task,
): Promise<Result<{ task: Task; outcome: GateOutcome | null }>> {
  await reconcilePickerCompletions(ctx, task).catch(() => {})
  const decided = await pendingDecision(ctx, task)
  if (decided === null) return ok({ task, outcome: null })
  const settled = await settle(ctx, task, decided)
  if (!settled.ok) return settledRefusal(ctx, task, decided, settled)
  const now = (await loadTask(ctx, { root: task.repoRoot, id: task.repoId }, task.slug)) ?? task
  return ok({ task: now, outcome: settled.data })
}

/**
 * A build lives in one checkout; say so instead of working on a stale copy. Before the build has
 * started anywhere, any checkout may start it.
 */
export async function wrongCheckout(ctx: Ctx, task: Task): Promise<Result<never> | null> {
  const session = await readSession(ctx, task)
  if (session === null || session.checkout === task.repoRoot) return null
  if (!BUILD_STAGES.includes(session.phase) || !(await ctx.fs.exists(session.checkout))) return null
  if (task.stage === "implement" && !(await buildStarted(ctx, task))) return null
  return refused(
    `This task's build lives in ${session.checkout}.`,
    [{ what: "the build continued there", move: `cd ${session.checkout} && qualitylayer next` }],
    "wrong_checkout",
  )
}

/** What a verb in a later step needs while the task is still at Plan: the person's approval. */
export async function approvalFirst(ctx: Ctx, task: Task): Promise<Result<never>> {
  const gate = await readGate(ctx, task)
  const open =
    gate !== null && gate.target !== FINAL && gate.settled !== true && gate.decision === "pending"
  return refused(`${task.slug} is at Plan: the build starts once the person approves it.`, [
    open
      ? { what: "the person's approval of the Plan", move: "qualitylayer next" }
      : { what: "the Plan's gate, open", move: "qualitylayer gate open plan" },
  ])
}
