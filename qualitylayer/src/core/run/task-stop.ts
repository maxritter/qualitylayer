import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { RunRecord } from "./contracts.ts"
import { controlRun } from "./control.ts"
import { releaseRunLeases } from "./lease.ts"
import { identityState, listRuns, readHost, readRun } from "./registry.ts"

export function belongsToTask(run: RunRecord, task: string): boolean {
  if (run.task === task) return true
  if (run.purpose.kind === "task") return run.purpose.task === task
  return (
    run.purpose.kind === "terminal" &&
    run.purpose.context?.kind === "task" &&
    run.purpose.context.task === task
  )
}

function isPriorCleanHost(run: RunRecord, host: ReturnType<typeof readHost>): boolean {
  if (!host || host.generation >= run.generation) return false
  if (run.lead || host.cleanup?.complete !== true) return false
  if (!run.host) return true
  try {
    return identityState(run.host) === "dead"
  } catch {
    return false
  }
}

function stopBlocker(ctx: Ctx, run: RunRecord): string | null {
  if (run.status !== "stopped" && run.status !== "failed") return `run status is ${run.status}`
  const host = readHost(ctx.home, run.id)
  if (run.cleanup?.complete === false || host?.cleanup?.complete === false)
    return "cleanup is incomplete"
  if (host && !isPriorCleanHost(run, host) && host.generation !== run.generation) {
    return `host generation ${host.generation} does not match run generation ${run.generation}`
  }
  const priorHostWitness =
    host && (!run.host || host.pid !== run.host.pid)
      ? {
          pid: host.pid,
          processStart: host.processStart,
          pidDomain: host.pidDomain,
          knownBy: "host" as const,
        }
      : undefined
  const entries: readonly [string, RunRecord["host"]][] = [
    ["host", run.host],
    ["host", priorHostWitness],
    ["lead", run.lead],
    ["host lead", host?.lead],
    ...(host?.descendants ?? []).map((p): [string, RunRecord["host"]] => ["descendant", p]),
  ]
  for (const [role, identity] of entries) {
    if (!identity) continue
    const state = identityState(identity)
    if (state !== "dead") return `${role} pid ${identity.pid} is ${state}`
  }
  return null
}

function stopped(ctx: Ctx, run: RunRecord): boolean {
  return stopBlocker(ctx, run) === null
}

/** Stops one managed session of the task as its Stop does; throws when anything of it may still run. */
export async function stopRun(ctx: Ctx, task: string, saved: RunRecord): Promise<void> {
  const current = readRun(ctx.home, saved.id)
  if (!current) {
    if (!stopped(ctx, saved)) throw new Error("The session's cleanup could not be verified")
    return
  }
  if (!belongsToTask(current, task)) return
  if (current.generation !== saved.generation) throw new Error("The session generation changed")
  const ended = await controlRun(ctx, current, { action: "stop", generation: current.generation })
  await releaseRunLeases(ctx, ended.id, ended.generation)
  const latest = readRun(ctx.home, ended.id)
  if (latest && latest.generation !== ended.generation)
    throw new Error("The session generation changed")
  const blocker = stopBlocker(ctx, latest ?? ended)
  if (blocker !== null)
    throw new Error(`Owned processes are still running or unverified (${blocker})`)
}

/** Stopping a task's managed sessions before archiving or deleting, using normal Stop. */
export async function stopTaskRuns(
  ctx: Ctx,
  task: string,
  action: "delete" | "archive" = "delete",
): Promise<Result<null>> {
  const past = action === "archive" ? "archived" : "deleted"
  const gerund = action === "archive" ? "archiving" : "deleting"
  const runs = listRuns(ctx.home).filter((run) => belongsToTask(run, task))
  for (const saved of runs) {
    try {
      await stopRun(ctx, task, saved)
    } catch (cause) {
      return err({
        code: "held",
        message: `The task was not ${past} because session ${saved.id} could not be stopped: ${cause instanceof Error ? cause.message : String(cause)}. Stop it and try ${gerund} again.`,
      })
    }
  }
  const remaining = listRuns(ctx.home).filter((run) => belongsToTask(run, task))
  if (remaining.some((run) => !stopped(ctx, run)))
    return err({
      code: "held",
      message: `The task was not ${past} because a session is still active. Stop it and try ${gerund} again.`,
    })
  return ok(null)
}
