import { realpathSync } from "node:fs"
import { isAbsolute, join, resolve } from "node:path"
import { AGENT_NAMES } from "../core/agents/ids.ts"
import { parseDoc } from "../core/docs/frontmatter.ts"
import { folderDoc } from "../core/docs/names.ts"
import { approvalCurrent } from "../core/gate/revision.ts"
import { canonicalPath } from "../core/platform.ts"
import type { ExtraPlanner } from "../core/review/planners.ts"
import { installedAgents } from "../core/review/vendors.ts"
import type { RunRecord, StartRequest } from "../core/run/contracts.ts"
import { LIMITS } from "../core/run/protocol.ts"
import { listRuns } from "../core/run/registry.ts"
import { validateNativeWorktree } from "../core/run/worktree.ts"
import { loadTask, type Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import type { LaunchContext } from "./run-purpose-context.ts"
import { stableChoices } from "./runs-types.ts"

/** Extra planners run only for a task with a plan, on agents this computer can start. */
export async function assertPlannersRun(
  ctx: Ctx,
  planners: readonly ExtraPlanner[],
  task?: Task,
): Promise<void> {
  if (task?.type === "chat" || task?.type === "review")
    throw new Error("Extra planners read a plan, and a Chat or a review has none")
  const installed = await installedAgents(ctx)
  const missing = planners.find((p) => !installed.includes(p.agent))
  if (missing !== undefined) {
    throw new Error(
      `${AGENT_NAMES[missing.agent]} is not set up on this computer, so it cannot plan here`,
    )
  }
}

export async function verifyStartSource(
  ctx: Ctx,
  run: RunRecord,
  input: StartRequest,
  saved?: string,
): Promise<string> {
  if (saved && Buffer.byteLength(saved) > LIMITS.frameBytes)
    throw new Error("Recorded start choices exceed their bound")
  const original = saved ? (JSON.parse(saved) as StartRequest) : undefined
  const recorded = run.sourceCheckout ?? original?.cwd
  if (typeof recorded !== "string" || !isAbsolute(recorded))
    throw new Error("This start has no verified original checkout; inspect its kept session")
  const source = canonicalPath(realpathSync(recorded))
  if (original?.cwd && canonicalPath(realpathSync(resolve(original.cwd))) !== source)
    throw new Error("The recorded start request belongs to another original checkout")
  if (original && stableChoices(original, source) !== stableChoices(input, source))
    throw new Error("This idempotency key belongs to different start choices")
  const incoming = input.cwd ? canonicalPath(realpathSync(resolve(input.cwd))) : source
  if (incoming !== source && incoming !== run.cwd)
    throw new Error("This idempotency key belongs to another checkout")
  if (run.worktreePath || run.cwd !== source) {
    if (
      !run.branch ||
      run.cwd === source ||
      run.worktreePath !== run.cwd ||
      run.startPhase === "validated"
    )
      throw new Error("This start has no verified kept workspace")
    await validateNativeWorktree(ctx, source, run.id, run.branch, run.cwd)
  }
  return source
}

async function isMatchingApprovedTask(
  ctx: Ctx,
  sourceTask: Task,
  rebound: Task | null,
  expectedRuntimeDir: string | undefined,
): Promise<boolean> {
  if (!rebound || rebound.runtimeDir !== expectedRuntimeDir) return false
  const planName = folderDoc("plan")
  const sourcePlan = parseDoc(await ctx.fs.readFile(join(sourceTask.dir, planName))).frontmatter
  const keptPlan = parseDoc(await ctx.fs.readFile(join(rebound.dir, planName))).frontmatter
  if (sourcePlan?.review_basis !== keptPlan?.review_basis) return false
  return (
    (await approvalCurrent(ctx, sourceTask, planName)) &&
    (await approvalCurrent(ctx, rebound, planName))
  )
}

export async function verifyKeptWorkspace(
  ctx: Ctx,
  current: RunRecord,
  context: LaunchContext,
): Promise<void> {
  if (context.works !== "worktree") throw new Error("The recorded start uses a worktree")
  if (context.task) {
    if (context.planGate) {
      throw new Error(
        "This kept workspace belongs to an earlier Plan; start from the current approval",
      )
    }
    const rebound = await loadTask(
      ctx,
      { root: current.cwd, id: context.task.repoId, commonDir: "" },
      context.task.slug,
      true,
    )
    if (!(await isMatchingApprovedTask(ctx, context.task, rebound, current.taskRuntimeDir)))
      throw new Error("The kept workspace does not hold this run's current approved task")
    context.task = rebound as Task
  }
  context.cwd = current.cwd
}

function isPlannerForTask(run: RunRecord, planningTask: string): boolean {
  if (run.purpose.kind === "new-task" && run.task === planningTask) return true
  return (
    run.purpose.kind === "task" &&
    run.purpose.phase === "planning" &&
    run.purpose.task === planningTask
  )
}

export async function isApprovedPlanningHandoff(
  ctx: Ctx,
  input: StartRequest,
  context: LaunchContext,
): Promise<boolean> {
  const planningTask =
    input.purpose.kind === "task" && input.purpose.phase !== "planning"
      ? input.purpose.task
      : undefined
  if (!planningTask || !context.task) return false
  if (!listRuns(ctx.home).some((run) => isPlannerForTask(run, planningTask))) return false
  if (context.planGate) return true
  const planName = folderDoc("plan")
  const doc = parseDoc(await ctx.fs.readFile(join(context.task.dir, planName)))
  return doc.frontmatter?.approved === true && (await approvalCurrent(ctx, context.task, planName))
}
