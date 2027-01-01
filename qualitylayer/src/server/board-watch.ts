import { join } from "node:path"
import { dispatchBoard, type Launcher } from "../core/board/dispatch.ts"
import { installedPlanners } from "../core/board/planners.ts"
import type { RemoteBoardBridge } from "../core/board/remote-bridge.ts"
import { boardFile, readLedger } from "../core/board/store.ts"
import type { BoardCard } from "../core/board/types.ts"
import { admit } from "../core/licensing-client/admission.ts"
import type { Ctx } from "../ctx.ts"
import { registeredProjects } from "./api-projects.ts"
import { createRemoteBoardBridge } from "./board-mirror.ts"
import { watchRemoteBoards } from "./board-mirror-watch.ts"
import { repoFor } from "./board-repo.ts"
import { crashLine } from "./crash.ts"
import type { Machines } from "./machines/manager.ts"
import type { Hub } from "./watch.ts"

const REMOTE_FOLLOW_UP_DELAYS_MS = [200, 500, 1500, 4000, 8000]
const DISPATCH_STATES = ["scheduled", "active", "needs-you", "failed"]
const BOARD_EVENT =
  /\/projects\/([^/]+)\/(?:board\.json|tasks\/[^/]+\/(?:gate\.json|question[^/]*\.json|events\.ndjson|ship\.json|landing\.json))$/

const awaitsDispatch = (card: BoardCard) =>
  DISPATCH_STATES.includes(card.state) ||
  // The approval of its whole queues a part.
  (card.state === "idea" && card.partOf !== undefined) ||
  (card.state === "shipped" && !!card.remote && card.remote.landed !== true)

/** The other repositories the Board's parts build in: what happens there opens the next one here. */
const elsewhere = (cards: BoardCard[], id: string) =>
  new Set(cards.flatMap(({ task }) => task?.split("~")[0] ?? []).filter((each) => each !== id))

type Dispatched = {
  path: string
  changed: boolean
  pendingRemote?: boolean
  elsewhere: Set<string>
}

async function dispatchProject(
  ctx: Ctx,
  id: string,
  launch: Launcher,
  remoteBridge: RemoteBoardBridge | undefined,
  stopped: () => boolean,
): Promise<Dispatched | undefined> {
  if (!(await ctx.fs.exists(join(ctx.home, "projects", id, "board.json")))) return
  const repo = await repoFor(ctx, id)
  if (!repo || stopped()) return
  const state = await readLedger(ctx, repo)
  if (!state.cards.some(awaitsDispatch)) return
  // Without a licence the cards wait as they are, instead of failing one by one.
  if (!(await admit(ctx)).ok) return
  const agents = await installedPlanners(ctx)
  const dispatched = await dispatchBoard(ctx, repo, launch, agents, remoteBridge)
  const updated = await readLedger(ctx, repo)
  return {
    path: boardFile(ctx, repo),
    changed: updated.revision !== state.revision,
    pendingRemote: dispatched.pendingRemote,
    elsewhere: elsewhere(updated.cards, id),
  }
}

class BoardWatcher {
  readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  readonly followUpAttempts = new Map<string, number>()
  readonly running = new Set<string>()
  readonly again = new Set<string>()
  /** Each Board's other repositories, as its last pass found them. */
  readonly builds = new Map<string, Set<string>>()
  stopped = false

  constructor(
    readonly ctx: Ctx,
    readonly hub: Hub,
    readonly launch: Launcher,
    readonly remoteBridge: RemoteBoardBridge | undefined,
  ) {}

  async process(id: string) {
    this.timers.delete(id)
    if (this.stopped) return
    if (this.running.has(id)) {
      this.again.add(id)
      return
    }
    this.running.add(id)
    try {
      const outcome = await dispatchProject(
        this.ctx,
        id,
        this.launch,
        this.remoteBridge,
        () => this.stopped,
      )
      if (outcome) this.settle(id, outcome)
    } catch (e) {
      crashLine(this.ctx.home, "task", e)
    } finally {
      this.running.delete(id)
      if (this.again.delete(id)) this.schedule(id)
    }
  }

  settle(id: string, outcome: Dispatched) {
    this.builds.set(id, outcome.elsewhere)
    if (outcome.changed) {
      this.followUpAttempts.delete(id)
      this.hub.publishClients({ type: "task-changed", path: outcome.path })
      this.again.add(id)
    } else if (outcome.pendingRemote) {
      this.backOff(id)
    } else {
      this.followUpAttempts.delete(id)
    }
  }

  /** Bounded exponential backoff while a remote fast-ack dispatch is still settling. */
  backOff(id: string) {
    const attempt = this.followUpAttempts.get(id) ?? 0
    const delay = REMOTE_FOLLOW_UP_DELAYS_MS[attempt]
    if (delay === undefined) return
    this.followUpAttempts.set(id, attempt + 1)
    this.schedule(id, delay)
  }

  schedule(id: string, delayMs = 120, resetBackoff = false) {
    if (resetBackoff) this.followUpAttempts.delete(id)
    if (!this.stopped && !this.timers.has(id))
      this.timers.set(
        id,
        setTimeout(() => void this.process(id), delayMs),
      )
  }

  observe(path: string | undefined) {
    if (!path) return
    const match = BOARD_EVENT.exec(path.replaceAll("\\", "/"))
    const project = match?.[1]
    if (!project) return
    this.schedule(project, 120, true)
    for (const [board, others] of this.builds)
      if (others.has(project)) this.schedule(board, 120, true)
  }

  stop() {
    this.stopped = true
    for (const timer of this.timers.values()) clearTimeout(timer)
  }
}

/** Coalesce durable board and workflow events. A write during launch schedules one follow-up. */
export function watchBoards(
  ctx: Ctx,
  hub: Hub,
  launch: Launcher,
  opts?: { machines?: Machines; remoteTimeoutMs?: number },
) {
  const remoteBridge = opts?.machines
    ? createRemoteBoardBridge(ctx, opts.machines, { dispatchTimeoutMs: opts.remoteTimeoutMs })
    : undefined
  const watcher = new BoardWatcher(ctx, hub, launch, remoteBridge)
  const all = () =>
    registeredProjects(ctx)
      .then((entries) => {
        for (const entry of entries) watcher.schedule(entry.id)
      })
      .catch((e) => crashLine(ctx.home, "task", e))
  const off = hub.observe((event) => {
    if (event.type === "licence-changed") void all()
    else watcher.observe(event.path)
  })
  const stopMirror = opts?.machines
    ? watchRemoteBoards(ctx, hub, opts.machines, (projectId) =>
        watcher.schedule(projectId, 120, true),
      )
    : () => {}
  void all()
  return () => {
    watcher.stopped = true
    off()
    stopMirror()
    watcher.stop()
  }
}
