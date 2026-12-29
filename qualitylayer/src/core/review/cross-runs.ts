// Persisting, starting, polling, and reconciling detached cross-review worker runs.

import { spawn } from "node:child_process"
import { closeSync, openSync } from "node:fs"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Reviewer } from "../agents/binary.ts"
import type { CrossReviewPoint } from "../config.ts"
import { waitForPathChange } from "../fs-watch.ts"
import { type BuildPlace, buildPlace } from "../git/build-place.ts"
import { nativeCommand } from "../platform.ts"
import { pidAlive, selfCommand } from "../self.ts"
import type { Task } from "../task/store.ts"
import { needsCheckout } from "./checkout.ts"
import { copyMs } from "./copy-limits.ts"
import { hardStopMs, MINUTE, POINT_TARGET, reviewWorkerEnv } from "./cross-env.ts"
import { reviewWorkerArguments } from "./cross-flags.ts"
import type { CrossReviewStep, GateStep, ReviewKind, ReviewPoint } from "./cross-step.ts"
import type { PanelProgress } from "./panel.ts"
import { installedAgents } from "./vendors.ts"

export type ReviewState = "running" | "done" | "failed" | "timed_out"

export type ReviewRun = {
  point: ReviewPoint
  by: Reviewer
  name: string
  model: string
  state: ReviewState
  started: number
  ended?: number
  /** Why this reviewer: "Codex (GPT) checks Claude's work." Absent when a person ran the review. */
  why?: string
  /** The findings in the answer, when it has any to count. */
  findings?: number
  /** What the reviewer is doing now. */
  line?: string
  /** Why a review that could not run did not, in plain words (the details are in the review file). */
  reason?: string
  at?: number
  /** The process doing the work. */
  pid?: number
  /** `sonnet` and `same-family`: see `ReviewKind`. */
  kind?: ReviewKind
  /** A panel's round and how each member stands; absent for a single review. */
  panel?: PanelProgress
  /** Where the change stood that a second opinion on it was given to read. */
  place?: BuildPlace
  /** Digest of the Plan documents supplied to the reviewer. Older records have no binding. */
  planInput?: string
}

export type GateRun = ReviewRun & { point: CrossReviewPoint }

export const runPath = (task: Pick<Task, "runtimeDir">, point: ReviewPoint) =>
  join(task.runtimeDir, `review-${point}.json`)
const runLockPath = (task: Pick<Task, "runtimeDir">, point: ReviewPoint) =>
  join(task.runtimeDir, `review-${point}.lock`)
const startupPath = (task: Pick<Task, "runtimeDir">, point: ReviewPoint, started: number) =>
  join(task.runtimeDir, `review-${point}-${started}-startup.log`)

async function writeRunRecord(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  run: ReviewRun,
): Promise<void> {
  await ctx.fs.atomicWrite(runPath(task, run.point), `${JSON.stringify(run, null, 2)}\n`)
}

export async function writeRun(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  run: ReviewRun,
): Promise<void> {
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.withLock(runLockPath(task, run.point), () => writeRunRecord(ctx, task, run), {
    createParent: false,
    label: "updating review state",
  })
}

async function storedRun(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  point: ReviewPoint,
): Promise<ReviewRun | null> {
  const path = runPath(task, point)
  if (!(await ctx.fs.exists(path))) return null
  try {
    return JSON.parse(await ctx.fs.readFile(path)) as ReviewRun
  } catch {
    return null
  }
}

async function readStartupTail(ctx: Ctx, log: string): Promise<string> {
  if (!(await ctx.fs.exists(log))) return ""
  const size = await ctx.fs.stat?.(log)
  const chunk =
    ctx.fs.readRange && size
      ? await ctx.fs.readRange(log, Math.max(0, size.size - 4096), 4096)
      : (await ctx.fs.readFile(log)).slice(-4096)
  return chunk.trim()
}

function isSameDeadRun(current: ReviewRun | null, prior: ReviewRun): current is ReviewRun {
  if (current === null || current.state !== "running" || current.pid === undefined) return false
  const sameWorker = current.started === prior.started && current.pid === prior.pid
  return sameWorker && !pidAlive(current.pid)
}

/** A review's state; one whose process ended without an answer counts as failed. */
export async function readRun(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  point: ReviewPoint,
): Promise<ReviewRun | null> {
  const run = await storedRun(ctx, task, point)
  if (run === null) return null
  if (run.state !== "running" || run.pid === undefined || pidAlive(run.pid)) return run
  return ctx.fs.withLock(
    runLockPath(task, point),
    async () => {
      const current = await storedRun(ctx, task, point)
      if (!isSameDeadRun(current, run)) return current
      const reason = await readStartupTail(ctx, startupPath(task, point, current.started))
      const failed: ReviewRun = {
        ...current,
        state: "failed",
        ended: ctx.clock.now(),
        reason: `${current.name} stopped before it answered`,
        ...(reason ? { line: `Review worker stopped before its report: ${reason}` } : {}),
      }
      await writeRunRecord(ctx, task, failed)
      return failed
    },
    { createParent: false, label: "updating review state" },
  )
}

/** The reviews this task has started, for the Cockpit's status box. */
export async function reviewRuns(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<ReviewRun[]> {
  const runs: ReviewRun[] = []
  for (const point of Object.keys(POINT_TARGET) as CrossReviewPoint[]) {
    const run = await readRun(ctx, task, point)
    if (run !== null) runs.push(run)
  }
  return runs
}

async function spawnReviewWorker(
  ctx: Ctx,
  task: Task,
  step: CrossReviewStep,
  started: number,
): Promise<number | undefined> {
  const [command, ...args] = selfCommand(reviewWorkerArguments(task, step))
  const [program, ...parameters] = nativeCommand(command as string, args)
  await ctx.fs.mkdir(task.runtimeDir)
  const log = startupPath(task, step.point, started)
  await ctx.fs.writeFile(log, "", { mode: 0o600, exclusive: true })
  const stderr = openSync(log, "a")
  let child: ReturnType<typeof spawn>
  try {
    child = spawn(program as string, parameters, {
      cwd: task.repoRoot,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", stderr, stderr],
      env: await reviewWorkerEnv(ctx, await installedAgents(ctx), step),
    })
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", resolve)
      child.once("error", reject)
    })
  } finally {
    closeSync(stderr)
  }
  child.unref()
  return child.pid
}

/** Start the review a ready document asks for, once per point. */
export function startReview(ctx: Ctx, task: Task, step: GateStep): Promise<GateRun>
export function startReview(ctx: Ctx, task: Task, step: CrossReviewStep): Promise<ReviewRun>
export async function startReview(ctx: Ctx, task: Task, step: CrossReviewStep): Promise<ReviewRun> {
  const known = await readRun(ctx, task, step.point)
  if (known !== null) return known
  const now = ctx.clock.now()
  if (await ctx.fs.exists(step.file)) {
    const answered: ReviewRun = {
      point: step.point,
      by: step.by,
      name: step.name,
      model: step.model,
      state: "done",
      started: now,
      ended: now,
      ...(step.kind !== undefined ? { kind: step.kind } : {}),
      ...(step.why !== undefined ? { why: step.why } : {}),
    }
    await writeRun(ctx, task, answered)
    return answered
  }
  const run: ReviewRun = {
    point: step.point,
    by: step.by,
    name: step.name,
    model: step.model,
    state: "running",
    started: now,
    ...(step.point === "verify" ? { place: await buildPlace(ctx, task) } : {}),
    ...(step.kind !== undefined ? { kind: step.kind } : {}),
    ...(step.why !== undefined ? { why: step.why } : {}),
    ...(step.panel !== undefined
      ? {
          panel: {
            round: 1 as const,
            members: step.panel.map((seat) => ({ ...seat, round1: "running" as const })),
          },
        }
      : {}),
  }
  try {
    const pid = await spawnReviewWorker(ctx, task, step, run.started)
    if (pid !== undefined) run.pid = pid
  } catch (cause) {
    const failed: ReviewRun = {
      ...run,
      state: "failed",
      ended: ctx.clock.now(),
      line: String(cause),
      reason: `${step.name} could not be started`,
    }
    await writeRun(ctx, task, failed)
    return failed
  }
  await writeRun(ctx, task, run)
  return run
}

/** Block until the review has ended, one way or another; null when none was started. */
export async function waitForReview(
  ctx: Ctx,
  task: Task,
  point: ReviewPoint,
): Promise<ReviewRun | null> {
  const began = ctx.clock.now()
  for (;;) {
    const run = await readRun(ctx, task, point)
    if (run === null || run.state !== "running") return run
    const seats = run.panel?.members ?? [run]
    const copying = seats.some((seat) => needsCheckout(seat.by as Reviewer)) ? copyMs() : 0
    const rounds = run.panel !== undefined ? 2 : 1
    const deadline = began + rounds * (hardStopMs(ctx) + copying) + MINUTE
    const remaining = deadline - ctx.clock.now()
    if (remaining <= 0) return run
    await waitForPathChange(task.runtimeDir, Math.min(remaining, 5_000), (ms) =>
      ctx.clock.sleep(Math.min(ms, 500)),
    )
  }
}
