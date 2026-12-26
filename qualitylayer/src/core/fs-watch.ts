// Event-driven filesystem change waiting via `fs.watch` (replaces 1-5s polling loops).
// Always closes watchers and timers cleanly so zero file descriptors or handles leak.

import { existsSync, watch } from "node:fs"
import { dirname } from "node:path"

export type WatchOutcome = "changed" | "timeout"

/**
 * Wait until `targetPath` (or its parent directory) emits a filesystem event, or `timeoutMs` elapses.
 * Falls back cleanly to a single bounded timer if `targetPath` does not exist on the real filesystem
 * (for example, in unit tests running against a virtual in-memory `Ctx.fs`).
 *
 * Only a command's own wait calls this, never the server: the timer keeps the process alive, because
 * Bun ends one that has nothing else left to do with code 0 and no output. The watcher does not.
 */
export function waitForPathChange(
  targetPath: string,
  timeoutMs: number,
  sleepFallback?: (ms: number) => Promise<void>,
): Promise<WatchOutcome> {
  const waitMs = Math.max(1, Math.floor(timeoutMs))
  const watchTarget = existsSync(targetPath)
    ? targetPath
    : existsSync(dirname(targetPath))
      ? dirname(targetPath)
      : null
  if (watchTarget === null) {
    if (sleepFallback) return sleepFallback(waitMs).then(() => "timeout")
    return new Promise((resolve) => {
      setTimeout(() => resolve("timeout"), waitMs)
    })
  }
  return new Promise((resolve) => {
    let done = false
    let watcher: ReturnType<typeof watch> | null = null
    const finish = (outcome: WatchOutcome) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try {
        watcher?.close()
      } catch {
        // watcher already closed
      }
      resolve(outcome)
    }
    const timer = setTimeout(() => finish("timeout"), waitMs)
    try {
      watcher = watch(watchTarget, { persistent: false }, () => finish("changed"))
      watcher.on("error", () => finish("changed"))
    } catch {
      finish("timeout")
    }
  })
}
