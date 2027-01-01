import { join } from "node:path"
import { type Ctx, err, type Result } from "../../ctx.ts"
import { resolveRepo } from "../paths.ts"
import { loadTask, type Task } from "../task/store.ts"
import { fromLead, managed, ownSession } from "./bind.ts"
import {
  checkBoundTaskArgs,
  checkPlanningBuildEntry,
  effectiveExpectedTask,
  isClosedBoundTask,
  resolveManagedBriefsDir,
  verifyBoundTaskCheckout,
} from "./bind-next-checks.ts"
import type { RunRecord } from "./contracts.ts"
import { refreshRunLeases } from "./lease.ts"
import { clearPendingHandover, tryPromoteForImplement } from "./promote-build.ts"
import { readRun, runDir } from "./registry.ts"

type WorkflowRun = RunRecord & {
  purpose: Exclude<RunRecord["purpose"], { kind: "artifact" | "factory" }>
}

/** A session on one artifact or one factory, outside the task workflow; null for any other. */
const boundTo = (run: RunRecord): "artifact" | "factory" | null =>
  run.purpose.kind === "artifact" || run.purpose.kind === "factory" ? run.purpose.kind : null

/** Whether this command runs in the lead session of the run the App started for this task. */
export function matchesPlanningRun(
  ctx: Ctx,
  run: RunRecord | null,
  task: Task,
): run is WorkflowRun {
  if (!run || boundTo(run) || run.status !== "running") return false
  const expected = run.task ?? (run.purpose.kind === "task" ? run.purpose.task : undefined)
  const sameTask = expected === task.slug || expected === `${task.repoId}~${task.slug}`
  const ownLead =
    Boolean(run.nativeSession) &&
    ownSession(ctx, run) === run.nativeSession &&
    fromLead(ctx, run, process.pid)
  return sameTask && ownLead
}

function isLeadForNext(
  ctx: Ctx,
  current: RunRecord | null,
  generation: number,
): current is WorkflowRun {
  if (!current || boundTo(current) || current.generation !== generation || !current.nativeSession)
    return false
  return ownSession(ctx, current) === current.nativeSession && fromLead(ctx, current, process.pid)
}

async function bindResultTask<T extends { task?: unknown }>(
  ctx: Ctx,
  runId: string,
  current: RunRecord,
  result: Result<T>,
  allowRebindFromClosed = false,
): Promise<Result<T>> {
  if (!result.ok || typeof result.data.task !== "string") return result
  const after = readRun(ctx.home, runId)
  if (!after || after.generation !== current.generation)
    return err({ code: "bad_args", message: "The run generation changed before it could bind." })
  const repo = await resolveRepo(ctx)
  const slug = result.data.task.split("~").at(-1) ?? result.data.task
  const task = repo.ok ? await loadTask(ctx, repo.data, slug) : null
  if (!task)
    return err({ code: "bad_args", message: "The created task could not be bound to this run." })
  const target = `${task.repoId}~${task.slug}`
  const different = after.task !== undefined && after.task !== task.slug && after.task !== target
  const canRebind =
    different && allowRebindFromClosed && (await isClosedBoundTask(ctx, after.task ?? ""))
  if (different && !canRebind)
    return err({ code: "bad_args", message: "This run is already bound to another task." })
  await refreshRunLeases(ctx, current, {
    task: canRebind ? target : (after.task ?? target),
    taskRuntimeDir: task.runtimeDir,
  })
  return result
}

async function buildManagedNextContext(
  ctx: Ctx,
  current: WorkflowRun,
  expected: string | undefined,
  args: string[],
): Promise<Result<{ boundCtx: Ctx; selectedAt: number }>> {
  const planningCheck = await checkPlanningBuildEntry(
    ctx,
    current,
    expected,
    args,
    tryPromoteForImplement,
  )
  if (!planningCheck.ok) return planningCheck
  const planningOnly = planningCheck.data
  if (
    !planningOnly &&
    args.includes("--implement") &&
    current.pendingHandover?.mode === "continue"
  ) {
    clearPendingHandover(ctx, current)
  }
  const selectedAt = args.indexOf("--task")
  const explicitTask = ctx.invocationTask ?? (selectedAt >= 0 ? args[selectedAt + 1] : undefined)
  const argsCheck = checkBoundTaskArgs(ctx, expected, explicitTask, args)
  if (!argsCheck.ok) return argsCheck
  const briefs = await resolveManagedBriefsDir(ctx, current, expected)
  if (!briefs.ok) return briefs
  const boundCtx: Ctx = {
    ...ctx,
    managedRunPurpose: current.purpose.kind,
    managedBriefsDir: briefs.data,
    env: {
      get: (name: string) =>
        name === "QUALITYLAYER_TASK" && expected ? expected.split("~").at(-1) : ctx.env.get(name),
      cwd: () => ctx.env.cwd(),
    },
  }
  return { ok: true, data: { boundCtx, selectedAt } }
}

async function runManagedNextLocked<T extends { task?: unknown }>(
  ctx: Ctx,
  run: RunRecord,
  args: string[],
  action: (ctx: Ctx) => Promise<Result<T>>,
  options?: { allowRebindFromClosed?: boolean },
): Promise<Result<T>> {
  const current = readRun(ctx.home, run.id)
  const bound = current && boundTo(current)
  if (bound)
    return err({
      code: "bad_args",
      message: `An agent on this ${bound} cannot enter the task workflow.`,
    })
  if (!isLeadForNext(ctx, current, run.generation))
    return err({
      code: "bad_args",
      message:
        "Only this run's lead native session can bind its task. If the native process changed, use Stop then Resume on this task in the App to establish a verified generation; keep QUALITYLAYER_RUN intact.",
    })
  const expected = await effectiveExpectedTask(
    ctx,
    current,
    options?.allowRebindFromClosed === true,
  )
  if (expected) {
    const checkout = await verifyBoundTaskCheckout(ctx, current, expected)
    if (!checkout.ok) return checkout
  }
  const built = await buildManagedNextContext(ctx, current, expected, args)
  if (!built.ok) return built
  const { boundCtx, selectedAt } = built.data
  const selectedRepo = selectedAt >= 0 && !expected ? await resolveRepo(ctx) : null
  const selectedTask = selectedRepo?.ok
    ? await loadTask(ctx, selectedRepo.data, args[selectedAt + 1] ?? "")
    : null
  await refreshRunLeases(
    ctx,
    current,
    selectedTask
      ? {
          task: `${selectedTask.repoId}~${selectedTask.slug}`,
          taskRuntimeDir: selectedTask.runtimeDir,
        }
      : {},
  )
  return bindResultTask(
    ctx,
    run.id,
    current,
    await action(boundCtx),
    options?.allowRebindFromClosed === true,
  )
}

/** Validate before `next` creates, selects or advances anything; serialize first binding per run. */
export async function withManagedRunNext<T extends { task?: unknown }>(
  ctx: Ctx,
  args: string[],
  action: (ctx: Ctx) => Promise<Result<T>>,
  options?: { allowRebindFromClosed?: boolean },
): Promise<Result<T>> {
  if (!ctx.env.get("QUALITYLAYER_RUN")) return action(ctx)
  const run = managed(ctx)
  if (!run) return err({ code: "bad_args", message: "The managed run is missing." })
  const bound = boundTo(run)
  if (bound)
    return err({
      code: "bad_args",
      message: `This agent works on one ${bound}. Start a task from the App to enter the workflow.`,
    })
  return ctx.fs.withLock(join(runDir(ctx.home, run.id), ".bind.lock"), () =>
    runManagedNextLocked(ctx, run, args, action, options),
  )
}
