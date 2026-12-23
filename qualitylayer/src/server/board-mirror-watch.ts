import { join } from "node:path"
import { type Claim, type Ledger, readLedger } from "../core/board/store.ts"
import type { BoardCard } from "../core/board/types.ts"
import type { Ctx } from "../ctx.ts"
import { registeredProjects } from "./api-projects.ts"
import { parseJsonSafe } from "./board-mirror.ts"
import { crashLine } from "./crash.ts"
import type { Machines } from "./machines/manager.ts"
import type { Hub } from "./watch.ts"

const REOPEN_DELAYS_MS = [1000, 2000, 5000, 10000, 30000]
const LIVE_STATES = new Set<BoardCard["state"]>(["scheduled", "active", "needs-you"])
const WAKE_EVENTS = new Set(["task-changed", "run-changed", "gate-opened"])

function watchable(card: BoardCard, claim: Claim | undefined) {
  if (LIVE_STATES.has(card.state)) return true
  if (card.state === "failed") return claim?.attempted === true
  return card.state === "shipped" && card.remote?.landed !== true
}

function addLedgerTargets(needed: Map<string, Set<string>>, projectId: string, ledger: Ledger) {
  for (const card of ledger.cards) {
    const claim = ledger.claims[card.id]
    const target = card.remote?.machine ?? claim?.machine ?? card.machine
    if (!target || !watchable(card, claim)) continue
    const set = needed.get(target) ?? new Set<string>()
    set.add(projectId)
    needed.set(target, set)
  }
}

/** The projects each machine must mirror, keyed by machine id. */
async function neededMachines(ctx: Ctx) {
  const needed = new Map<string, Set<string>>()
  for (const p of await registeredProjects(ctx)) {
    const file = join(ctx.home, "projects", p.id, "board.json")
    if (!(await ctx.fs.exists(file))) continue
    const ledger = await readLedger(ctx, { id: p.id }).catch(() => null)
    if (ledger) addLedgerTargets(needed, p.id, ledger)
  }
  return needed
}

class RemoteBoardMirror {
  readonly subscriptions = new Map<string, () => void>()
  readonly machineProjects = new Map<string, Set<string>>()
  readonly wakeTimers = new Map<string, ReturnType<typeof setTimeout>>()
  // A stream can end while the machine still counts as connected: its server restarted behind a
  // forward that stayed up. Open it again after a growing wait, while a card still needs it.
  readonly reopenTimers = new Map<string, ReturnType<typeof setTimeout>>()
  readonly reopenAttempts = new Map<string, number>()
  refreshTimer: ReturnType<typeof setTimeout> | null = null
  stopped = false

  constructor(
    readonly ctx: Ctx,
    readonly machines: Machines,
    readonly wakeProject: (projectId: string) => void,
  ) {}

  reopenLater(machineId: string) {
    if (this.stopped || this.reopenTimers.has(machineId)) return
    const attempt = this.reopenAttempts.get(machineId) ?? 0
    this.reopenAttempts.set(machineId, attempt + 1)
    const delay = REOPEN_DELAYS_MS[Math.min(attempt, REOPEN_DELAYS_MS.length - 1)]
    this.reopenTimers.set(
      machineId,
      setTimeout(() => {
        this.reopenTimers.delete(machineId)
        this.scheduleRefresh()
      }, delay),
    )
  }

  wakeForMachine(machineId: string) {
    if (this.stopped || this.wakeTimers.has(machineId)) return
    this.wakeTimers.set(
      machineId,
      setTimeout(() => {
        this.wakeTimers.delete(machineId)
        if (this.stopped) return
        for (const projectId of this.machineProjects.get(machineId) ?? [])
          this.wakeProject(projectId)
      }, 80),
    )
  }

  wakeAll() {
    for (const set of this.machineProjects.values()) {
      for (const projectId of set) this.wakeProject(projectId)
    }
  }

  unsubscribeAll() {
    for (const unsub of this.subscriptions.values()) unsub()
    this.subscriptions.clear()
  }

  async refresh() {
    if (this.stopped) return
    try {
      const views = this.machines.list()
      if (views.length === 0) {
        this.unsubscribeAll()
        this.machineProjects.clear()
        return
      }
      const needed = await neededMachines(this.ctx)
      this.machineProjects.clear()
      for (const [m, set] of needed) this.machineProjects.set(m, set)
      const connectedIds = new Set(views.filter((v) => v.state === "connected").map((v) => v.id))
      this.dropStale(needed, connectedIds)
      for (const [machineId] of needed) {
        if (connectedIds.has(machineId) && !this.subscriptions.has(machineId)) this.open(machineId)
      }
    } catch (cause) {
      crashLine(this.ctx.home, "task", cause)
    }
  }

  /** Drop subscriptions for machines no longer needed or no longer connected. */
  dropStale(needed: Map<string, Set<string>>, connectedIds: Set<string>) {
    for (const [machineId, unsub] of [...this.subscriptions]) {
      if (needed.has(machineId) && connectedIds.has(machineId)) continue
      unsub()
      this.subscriptions.delete(machineId)
    }
  }

  /** Open one SSE stream for a connected machine that needs live mirroring. */
  open(machineId: string) {
    const unsub = this.machines.subscribeStream(
      machineId,
      (ev) => {
        this.reopenAttempts.delete(machineId)
        const payload = parseJsonSafe<{ type?: string }>(ev.data)
        if (WAKE_EVENTS.has(payload?.type ?? ev.event)) this.wakeForMachine(machineId)
      },
      () => {
        this.subscriptions.delete(machineId)
        this.reopenLater(machineId)
      },
    )
    if (!unsub) return
    this.subscriptions.set(machineId, unsub)
    // Immediately wake once on fresh connection/reconnection to catch up missed events!
    this.wakeForMachine(machineId)
  }

  scheduleRefresh() {
    if (this.stopped || this.refreshTimer !== null) return
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null
      void this.refresh()
    }, 60)
  }

  observe(ev: { type?: string; path?: string }) {
    if (ev.type === "machines-changed") {
      this.scheduleRefresh()
      // Also wake any project that has cards waiting for machines to reconnect
      this.wakeAll()
      return
    }
    if (ev.path?.replaceAll("\\", "/").endsWith("/board.json")) this.scheduleRefresh()
  }

  stop() {
    this.stopped = true
    if (this.refreshTimer !== null) clearTimeout(this.refreshTimer)
    for (const t of this.wakeTimers.values()) clearTimeout(t)
    this.wakeTimers.clear()
    for (const t of this.reopenTimers.values()) clearTimeout(t)
    this.reopenTimers.clear()
    this.unsubscribeAll()
  }
}

/**
 * Event-driven SSE mirror: opens one `/stream` subscription per connected machine that currently
 * owns any active, pending, or unlanded remote Board card, and wakes `watchBoards` on remote
 * task/run/gate updates or machine reconnects. Zero polling when idle or when 0 machines are paired.
 */
export function watchRemoteBoards(
  ctx: Ctx,
  hub: Hub,
  machines: Machines,
  wakeProject: (projectId: string) => void,
): () => void {
  const mirror = new RemoteBoardMirror(ctx, machines, wakeProject)
  const offHub = hub.observe((ev) => mirror.observe(ev))
  mirror.scheduleRefresh()
  return () => {
    mirror.stopped = true
    offHub()
    mirror.stop()
  }
}
