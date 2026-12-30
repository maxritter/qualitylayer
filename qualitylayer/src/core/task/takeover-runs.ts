// Managed-run inspection, dead-host reaping, and forced stopping for task takeover.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { canonicalPath } from "../platform.ts"
import type { RunRecord } from "../run/contracts.ts"
import { controlRun } from "../run/control.ts"
import { releaseRunLeases } from "../run/lease.ts"
import { isPlanningRunRecord } from "../run/promote-build.ts"
import { activeRun, listRuns, readRun } from "../run/registry.ts"
import { reapFinishedLingeringHost, settleDeadHost } from "../run/settle.ts"
import { belongsToTask, stopTaskRuns } from "../run/task-stop.ts"
import { keyOf, sessionKey } from "./binding.ts"
import type { Task } from "./store.ts"

function matchesTaskRun(run: RunRecord, task: Task): boolean {
  const key = `${task.repoId}~${task.slug}`
  if (belongsToTask(run, key)) return true
  if (run.taskRuntimeDir === task.runtimeDir) return true
  return belongsToTask(run, task.slug) && canonicalPath(run.cwd) === canonicalPath(task.repoRoot)
}

function isOwnRun(ctx: Ctx, run: RunRecord): boolean {
  const callerRun = ctx.env.get("QUALITYLAYER_RUN")?.trim()
  if (callerRun && callerRun === run.id) return true
  const callerKey = sessionKey(ctx.env)
  return Boolean(callerKey && run.nativeSession && keyOf(run.nativeSession) === callerKey)
}

async function reapAndFindLiveRuns(
  ctx: Ctx,
  otherRuns: readonly RunRecord[],
): Promise<{ reaped: string[]; live: RunRecord[] }> {
  const reaped: string[] = []
  const live: RunRecord[] = []
  for (const run of otherRuns) {
    const wasActive = activeRun(ctx.home, run)
    if (wasActive) {
      await reapFinishedLingeringHost(ctx.home, run)
      await settleDeadHost(ctx.home, run.id, run.generation, true)
    }
    const latest = readRun(ctx.home, run.id) ?? run
    if (!activeRun(ctx.home, latest)) {
      if (wasActive) {
        await releaseRunLeases(ctx, latest.id, latest.generation).catch(() => {})
        reaped.push(latest.id)
      }
      continue
    }
    live.push(latest)
  }
  return { reaped, live }
}

async function stopSingleRun(ctx: Ctx, slug: string, saved: RunRecord): Promise<Result<null>> {
  try {
    const current = readRun(ctx.home, saved.id)
    if (!current) return ok(null)
    if (current.generation !== saved.generation) throw new Error("The session generation changed")
    const ended = await controlRun(ctx, current, { action: "stop", generation: current.generation })
    await releaseRunLeases(ctx, ended.id, ended.generation)
    const latest = readRun(ctx.home, ended.id) ?? ended
    if (activeRun(ctx.home, latest)) throw new Error("Owned processes are still running")
    return ok(null)
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause)
    return err({
      code: "held",
      message: `Task ${slug} could not be taken over because session ${saved.id} could not be stopped: ${detail}. Stop it and try taking over again.`,
    })
  }
}

async function stopRunsForKeys(
  ctx: Ctx,
  task: Task,
  live: readonly RunRecord[],
): Promise<Result<null>> {
  const key = `${task.repoId}~${task.slug}`
  const keys = new Set<string>()
  for (const run of live) {
    if (belongsToTask(run, key)) keys.add(key)
    else if (belongsToTask(run, task.slug)) keys.add(task.slug)
  }
  if (keys.size === 0) keys.add(key)
  for (const target of keys) {
    const stopped = await stopTaskRuns(ctx, target, "archive")
    if (!stopped.ok) {
      return err({
        code: "held",
        message: stopped.error.message
          .replace(
            /^The task was not archived because /,
            `Task ${task.slug} could not be taken over because `,
          )
          .replace(/try archiving again\.$/, "try taking over again."),
      })
    }
  }
  return ok(null)
}

export async function settleOtherRuns(
  ctx: Ctx,
  task: Task,
  force: boolean,
): Promise<Result<string[]>> {
  const matched = listRuns(ctx.home).filter((run) => matchesTaskRun(run, task))
  const otherRuns = matched.filter((run) => !isOwnRun(ctx, run))
  const hasOwnRun = otherRuns.length < matched.length
  // The App's planner is done once its Plan is built, and a plain terminal is no agent: neither stands in
  // anybody's way.
  const built = task.stage !== "plan"
  const { reaped, live } = await reapAndFindLiveRuns(
    ctx,
    otherRuns.filter(
      (run) =>
        run.purpose.kind !== "terminal" && !(built && (run.handedOff || isPlanningRunRecord(run))),
    ),
  )
  if (live.length === 0) return ok(reaped)
  if (!force) {
    const names = live.map((run) => `${run.id} (${run.agent}, ${run.status})`).join(", ")
    return err({
      code: "held",
      message: `Task ${task.slug} has an active managed run (${names}). Stop it in the App or re-run with: qualitylayer task takeover ${task.slug} --force`,
    })
  }
  if (!hasOwnRun) {
    const stopped = await stopRunsForKeys(ctx, task, live)
    if (!stopped.ok) return stopped
  }
  for (const run of live) {
    const current = readRun(ctx.home, run.id)
    if (current && activeRun(ctx.home, current)) {
      const stopped = await stopSingleRun(ctx, task.slug, current)
      if (!stopped.ok) return stopped
    }
  }
  return ok([...reaped, ...live.map((run) => run.id)])
}
