// Scheduled build start (#267): persists per-task scheduled build launches under
// `<home>/schedules/` and arms one timer per waiting build (zero polling, re-armed on restart).
// If the machine sleeps >15 minutes past the target start time, the entry settles to `missed`
// instead of surprise-launching hours later.

import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { NativeAgent } from "../agents/ids.ts"
import { realTimers, type Timers } from "../limits/resume-record.ts"
import type { StartRequest } from "./contracts.ts"

export type ScheduledBuildState = "scheduled" | "started" | "missed" | "cancelled" | "failed"

export type ScheduledBuild = {
  taskId: string
  taskSlug: string
  taskTitle: string
  repoId: string
  repoRoot: string
  agent: NativeAgent
  model: string
  effort: string
  workers?: string
  works: "checkout" | "branch" | "worktree"
  branch?: string
  worktreePath?: string
  startAt: number
  createdAt: number
  state: ScheduledBuildState
  reason?: string
  settledAt?: number
  /** The command line set or moved it, on the person's word; absent for the App. */
  changedBy?: "command"
  runId?: string
  request: StartRequest
}

export type ScheduledBuildSummary = Omit<ScheduledBuild, "request">

/** If the machine was asleep more than 15 minutes past startAt, hold for explicit confirmation. */
export const MISSED_GRACE_MS = 15 * 60 * 1000
/** At most 30 days ahead. */
export const MAX_SCHEDULE_AHEAD_MS = 30 * 24 * 60 * 60 * 1000

const schedulesDir = (ctx: Ctx) => join(ctx.home, "schedules")
const entryFile = (ctx: Ctx, taskId: string) =>
  join(schedulesDir(ctx), `${createHash("sha256").update(taskId).digest("hex").slice(0, 24)}.json`)

function formatClock(ms: number): string {
  const date = new Date(ms)
  const hh = String(date.getHours()).padStart(2, "0")
  const mm = String(date.getMinutes()).padStart(2, "0")
  return `${hh}:${mm}`
}

export function summarizeSchedule(entry: ScheduledBuild): ScheduledBuildSummary {
  const { request: _request, ...summary } = entry
  return summary
}

function hasValidScheduleFields(parsed: Partial<ScheduledBuild>): boolean {
  const validIds = typeof parsed.taskId === "string" && typeof parsed.agent === "string"
  const validTime = typeof parsed.startAt === "number" && Number.isFinite(parsed.startAt)
  const validReq = typeof parsed.request === "object" && parsed.request !== null
  return validIds && validTime && typeof parsed.state === "string" && validReq
}

function parseEntry(raw: string): ScheduledBuild | null {
  try {
    const parsed = JSON.parse(raw) as Partial<ScheduledBuild>
    return hasValidScheduleFields(parsed) ? (parsed as ScheduledBuild) : null
  } catch {
    return null
  }
}

export type BuildSchedulerDeps = {
  isRunning: (taskId: string) => boolean
  /** The build began elsewhere while this one waited (another agent, a terminal). */
  buildStarted?: (taskId: string) => Promise<boolean>
  start: (entry: ScheduledBuild) => Promise<{ id: string }>
  changed?: () => void
  timers?: Timers
}

export class BuildScheduler {
  private entries = new Map<string, ScheduledBuild>()
  private waiting = new Map<string, unknown>()
  private firing = new Set<string>()
  private timers: Timers

  constructor(
    private ctx: Ctx,
    private deps: BuildSchedulerDeps,
  ) {
    this.timers = deps.timers ?? realTimers
  }

  /** Re-arm any scheduled builds saved before a server restart, marking stale ones missed. */
  async start(): Promise<void> {
    const dir = schedulesDir(this.ctx)
    const files = await this.ctx.fs.readdir(dir).catch(() => [] as string[])
    for (const file of files) {
      if (!file.endsWith(".json")) continue
      const entry = await this.readPath(join(dir, file))
      if (entry === null) continue
      if (entry.state === "scheduled") await this.armOrMiss(entry)
      else if (entry.state === "missed" || entry.state === "failed")
        this.entries.set(entry.taskId, entry)
    }
  }

  /** Active scheduled, missed, or failed entries, earliest first. */
  list(): ScheduledBuildSummary[] {
    return [...this.entries.values()]
      .filter((e) => e.state === "scheduled" || e.state === "missed" || e.state === "failed")
      .sort((a, b) => a.startAt - b.startAt)
      .map(summarizeSchedule)
  }

  /** Number of builds actively waiting on a timer (keeps the server alive). */
  scheduledCount(): number {
    let count = 0
    for (const entry of this.entries.values()) if (entry.state === "scheduled") count++
    return count
  }

  forTask(taskId: string): ScheduledBuildSummary | null {
    const entry = this.entries.get(taskId)
    if (!entry || !["scheduled", "missed", "failed"].includes(entry.state)) return null
    return summarizeSchedule(entry)
  }

  async schedule(entry: ScheduledBuild): Promise<ScheduledBuildSummary> {
    const next: ScheduledBuild = {
      ...entry,
      state: "scheduled",
      reason: undefined,
      settledAt: undefined,
    }
    await this.save(next)
    this.arm(next)
    return summarizeSchedule(next)
  }

  async reschedule(
    taskId: string,
    startAt: number,
    changedBy?: "command",
  ): Promise<ScheduledBuildSummary | null> {
    const existing = this.entries.get(taskId) ?? (await this.readTask(taskId))
    if (existing === null || existing.state === "started" || existing.state === "cancelled")
      return null
    const next: ScheduledBuild = {
      ...existing,
      startAt,
      changedBy,
      state: "scheduled",
      reason: undefined,
      settledAt: undefined,
    }
    await this.save(next)
    this.arm(next)
    return summarizeSchedule(next)
  }

  async cancel(taskId: string, reason = "Cancelled by you"): Promise<boolean> {
    const existing = this.entries.get(taskId) ?? (await this.readTask(taskId))
    if (existing === null || !["scheduled", "missed", "failed"].includes(existing.state))
      return false
    await this.settle(existing, "cancelled", reason)
    return true
  }

  async startNow(taskId: string, reason = "Started by you"): Promise<ScheduledBuildSummary | null> {
    const existing = this.entries.get(taskId) ?? (await this.readTask(taskId))
    if (existing === null || !["scheduled", "missed", "failed"].includes(existing.state))
      return null
    this.clearTimer(taskId)
    return this.execute(existing, reason)
  }

  dispose(): void {
    for (const handle of this.waiting.values()) this.timers.clear(handle)
    this.waiting.clear()
  }

  private clearTimer(taskId: string): void {
    const handle = this.waiting.get(taskId)
    if (handle !== undefined) this.timers.clear(handle)
    this.waiting.delete(taskId)
  }

  private async readPath(path: string): Promise<ScheduledBuild | null> {
    try {
      return parseEntry(await this.ctx.fs.readFile(path))
    } catch {
      return null
    }
  }

  private readTask(taskId: string): Promise<ScheduledBuild | null> {
    return this.readPath(entryFile(this.ctx, taskId))
  }

  private async save(entry: ScheduledBuild): Promise<void> {
    this.entries.set(entry.taskId, entry)
    await this.ctx.fs.mkdir(schedulesDir(this.ctx))
    await this.ctx.fs.atomicWrite(entryFile(this.ctx, entry.taskId), `${JSON.stringify(entry)}\n`)
    this.deps.changed?.()
  }

  private async settle(
    entry: ScheduledBuild,
    state: ScheduledBuildState,
    reason?: string,
    runId?: string,
  ): Promise<ScheduledBuildSummary> {
    this.clearTimer(entry.taskId)
    const next: ScheduledBuild = {
      ...entry,
      state,
      ...(reason !== undefined ? { reason } : {}),
      ...(runId !== undefined ? { runId } : {}),
      settledAt: this.ctx.clock.now(),
    }
    await this.save(next)
    return summarizeSchedule(next)
  }

  private async armOrMiss(entry: ScheduledBuild): Promise<void> {
    if (this.ctx.clock.now() - entry.startAt > MISSED_GRACE_MS) {
      await this.settle(
        entry,
        "missed",
        `QualityLayer wasn't awake at ${formatClock(entry.startAt)}. Nothing started automatically.`,
      )
      return
    }
    this.entries.set(entry.taskId, entry)
    this.arm(entry)
  }

  private arm(entry: ScheduledBuild): void {
    this.clearTimer(entry.taskId)
    const delay = Math.max(0, entry.startAt - this.ctx.clock.now())
    // Node/Bun timers cap at 2^31-1 ms (~24.8 days); re-arm incrementally for longer delays.
    const MAX_TIMER_MS = 2_147_483_000
    const slice = Math.min(delay, MAX_TIMER_MS)
    this.waiting.set(
      entry.taskId,
      this.timers.set(slice, () => {
        this.waiting.delete(entry.taskId)
        if (delay > MAX_TIMER_MS) {
          const current = this.entries.get(entry.taskId)
          if (current?.state === "scheduled") this.arm(current)
          return
        }
        void this.fire(entry.taskId).catch(() => {})
      }),
    )
  }

  private async fire(taskId: string): Promise<void> {
    const entry = this.entries.get(taskId) ?? (await this.readTask(taskId))
    if (entry?.state !== "scheduled") return
    if (this.ctx.clock.now() - entry.startAt > MISSED_GRACE_MS) {
      await this.settle(
        entry,
        "missed",
        `QualityLayer wasn't awake at ${formatClock(entry.startAt)}. Nothing started automatically.`,
      )
      return
    }
    await this.execute(entry)
  }

  private async execute(entry: ScheduledBuild, reason?: string): Promise<ScheduledBuildSummary> {
    if (this.firing.has(entry.taskId)) return summarizeSchedule(entry)
    this.firing.add(entry.taskId)
    try {
      if (this.deps.isRunning(entry.taskId)) {
        return await this.settle(entry, "cancelled", "A build is already running for this task.")
      }
      if (await this.deps.buildStarted?.(entry.taskId)) {
        return await this.settle(entry, "cancelled", "The build already started elsewhere.")
      }
      const started = await this.deps.start(entry)
      return await this.settle(entry, "started", reason, started.id)
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "The scheduled build could not start."
      return await this.settle(entry, "failed", msg)
    } finally {
      this.firing.delete(entry.taskId)
    }
  }
}
