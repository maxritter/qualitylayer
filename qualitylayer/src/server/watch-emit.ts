import type { FSWatcher } from "node:fs"
import { join, sep } from "node:path"
import type { Ctx } from "../ctx.ts"
import { docCache } from "./doc-cache.ts"
import type { Pace } from "./resource-guard.ts"
import {
  APPROVAL_FILES,
  classify,
  FIRST_EVENT_MS,
  type Hub,
  LIVE_EVENT_MS,
  LIVE_FILES,
  PAGE_EVENT_GAP_MS,
  type StreamEvent,
} from "./watch-hub.ts"
import { atomicStaging, type PublicationRecovery } from "./watch-publications.ts"

export type WatchState = {
  ctx: Ctx
  hub: Hub
  pace: Pace
  watchers: Map<string, FSWatcher>
  memoryChecks: Map<string, ReturnType<typeof setInterval>>
  changed: Map<StreamEvent["type"], string>
  live: ReturnType<typeof setTimeout> | undefined
  livePath: string | undefined
  flush: ReturnType<typeof setTimeout> | undefined
  lastFlush: number
  lastHeard: number
  sourceFolders: Set<string>
  projectFolders: Set<string> | undefined
  wanted: Set<string> | undefined
  recoveryRoots: Set<string> | undefined
  runtimeRoots: string[]
  approvals: string
  pickers: string
  automations: string
  /** The files directly in the home that are news: the automations file, its log, the settings. */
  homeFiles: Set<string>
  stopped: boolean
  refreshing: Promise<void> | undefined
  recovery: PublicationRecovery
  triggerRefresh: () => void
}

export function endMemoryCheck(state: WatchState, dir: string) {
  clearInterval(state.memoryChecks.get(dir))
  state.memoryChecks.delete(dir)
}

function isIgnoredRunPath(state: WatchState, path: string, aggregate: boolean): boolean {
  if (aggregate) return false
  const runs = join(state.ctx.home, "runs")
  const inRuns = path === runs || path.startsWith(`${runs}${sep}`)
  return inRuns && !["run-changed", "turn-recorded"].includes(classify(path))
}

function resolveWatchEventType(
  state: WatchState,
  path: string,
  aggregate: boolean,
): StreamEvent["type"] {
  if (aggregate) return "publication-changed"
  const inSource = [...state.sourceFolders].some(
    (folder) => path === folder || path.startsWith(`${folder}${sep}`),
  )
  return inSource ? "artifact-changed" : classify(path)
}

function schedulePacedFlush(state: WatchState, type: StreamEvent["type"], path: string) {
  // Settings and project records refresh Home and every task. Keep that wider refresh
  // when another task file changes in the same burst.
  const pending = type === "task-changed" ? state.changed.get(type) : undefined
  const refreshesHome =
    pending !== undefined &&
    (state.homeFiles.has(pending) ||
      (pending.endsWith(`${sep}project.json`) &&
        pending.startsWith(`${join(state.ctx.home, "projects")}${sep}`)))
  if (!refreshesHome) state.changed.set(type, path)
  if (state.flush !== undefined) return
  // The first change of a quiet moment goes out at once; the rest of a burst waits for the gap.
  const wait = Math.max(
    FIRST_EVENT_MS,
    state.lastFlush + PAGE_EVENT_GAP_MS * state.pace.factor - Date.now(),
  )
  state.flush = setTimeout(() => {
    state.flush = undefined
    state.lastFlush = Date.now()
    const kinds = [...state.changed]
    state.changed.clear()
    for (const [kind, last] of kinds) state.hub.publishClients({ type: kind, path: last })
  }, wait)
}

function scheduleLiveBroadcast(state: WatchState, path: string) {
  // One sign of life every few seconds.
  if (state.livePath === undefined || LIVE_FILES.test(path)) state.livePath = path
  state.live ??= setTimeout(() => {
    state.live = undefined
    const last = state.livePath
    state.livePath = undefined
    state.hub.publishClients({ type: "live-changed", path: last })
  }, LIVE_EVENT_MS * state.pace.factor)
}

export function emitWatchEvent(state: WatchState, path: string, aggregate = false) {
  if (state.stopped) return
  state.lastHeard = Date.now()
  if (atomicStaging(path)) return
  // Only the requests and answers are news; the view's lease marker changes on every read.
  const inApprovals =
    path.startsWith(`${state.approvals}${sep}`) || path.startsWith(`${state.pickers}${sep}`)
  if (!aggregate && inApprovals && !APPROVAL_FILES.test(path)) return
  if (aggregate || path.endsWith("project.json") || path.endsWith("artifact.json"))
    state.triggerRefresh()
  // Replay, sockets and PTY output are private terminal traffic, not page documents.
  if (isIgnoredRunPath(state, path, aggregate)) return
  // A document the server kept parsed is forgotten at once, before any pacing.
  const type = resolveWatchEventType(state, path, aggregate)
  if (aggregate) docCache.clear()
  else if (type !== "run-changed") docCache.drop(path)
  // Server-side work hears every path at once; only the page's events are paced.
  state.hub.notifyObservers({ type, path })
  if (type === "live-changed" && !inApprovals) {
    scheduleLiveBroadcast(state, path)
    return
  }
  schedulePacedFlush(state, type, path)
}
