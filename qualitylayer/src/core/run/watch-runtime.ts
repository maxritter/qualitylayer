// Event-driven filesystem watcher for runtime task state (batch answers, gate decisions).
// Uses `node:fs` `watch()` with a slow fallback check, zero tight polling, and guaranteed cleanup.

import { type FSWatcher, watch } from "node:fs"
import type { Ctx } from "../../ctx.ts"
import { detectAgent } from "../agents/detect.ts"
import { commandEndWakes } from "../agents/wakes.ts"
import { windows } from "../platform.ts"
import { pidAlive } from "../self.ts"
import { isArchived } from "../task/archive.ts"
import type { Task } from "../task/store.ts"

export const DEFAULT_WAIT_SLICE_MS = 540_000
const REAL_WATCH_FALLBACK_MS = 1_500
const VIRTUAL_FALLBACK_MS = 100
/** A wait with no limit may last for days: the watcher wakes it, and this catches what it missed. */
const ENDLESS_FALLBACK_MS = 30_000

/**
 * How long one wait lasts in milliseconds: `--wait-seconds`, the env override, or 540 s, under the
 * ten minutes an agent gives a command. An agent whose next turn starts when a background command
 * ends needs no such end: its wait lasts until there is something to say. Nor does Codex, which keeps
 * a command as a session of its own and polls it: each end would only cost it more calls.
 */
export function waitSliceMs(ctx: Ctx, seconds?: number): number {
  if (seconds !== undefined) return seconds * 1000
  const override = Number(ctx.env.get("QUALITYLAYER_WAIT_SLICE_MS"))
  if (Number.isFinite(override) && override > 0) return override
  const agent = detectAgent(ctx.env)
  return commandEndWakes(agent) || agent === "codex"
    ? Number.POSITIVE_INFINITY
    : DEFAULT_WAIT_SLICE_MS
}

export const TASK_GONE = "This task is archived or gone. Run `qualitylayer next --json`."

/** Nobody will act on this task any more: it is archived, or its records are gone. */
export const taskGone = async (ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<boolean> =>
  !(await ctx.fs.exists(task.runtimeDir)) || (await isArchived(ctx, task))

/**
 * Whether the shell that started this command, or the agent above it, is gone. A wait that outlives
 * them would take the person's answer and hand it to nobody.
 */
function readerGone(): () => boolean {
  const readers = [process.ppid]
  try {
    if (!windows) {
      const above = Bun.spawnSync(["ps", "-o", "ppid=", "-p", String(process.ppid)])
      readers.push(Number(above.stdout.toString().trim()))
    }
  } catch {
    // An agent's sandbox may forbid `ps`: the shell alone is watched.
  }
  return () => readers.some((pid) => pid > 1 && !pidAlive(pid))
}

function tryWatchDir(dir: string, onChange: () => void): FSWatcher | null {
  try {
    const watcher = watch(dir, onChange)
    watcher.on("error", () => {})
    return watcher
  } catch {
    return null
  }
}

function makeCoalescedRunner<T>(
  check: () => Promise<T | null>,
  isSettled: () => boolean,
  onFound: (value: T) => void,
): () => void {
  let checking = false
  let recheck = false
  const run = async () => {
    if (isSettled()) return
    if (checking) {
      recheck = true
      return
    }
    checking = true
    try {
      do {
        recheck = false
        const value = await check()
        if (value !== null) {
          onFound(value)
          return
        }
      } while (recheck && !isSettled())
    } finally {
      checking = false
    }
  }
  return () => {
    void run()
  }
}

const fallbackMs = (endless: boolean, watching: boolean): number => {
  if (endless) return ENDLESS_FALLBACK_MS
  return watching ? REAL_WATCH_FALLBACK_MS : VIRTUAL_FALLBACK_MS
}

/**
 * Wait until `ready()` returns a non-null value or `timeoutMs` elapses (returning `null`).
 * Watches `dir`, or each of several, with `node:fs` `watch()` when available on disk, backed by a low-frequency fallback
 * interval, and cleans up watcher, timers, and signal listeners on exit.
 */
export async function waitForRuntimeChange<T>(
  dir: string | readonly string[],
  ready: () => Promise<T | null>,
  timeoutMs: number,
): Promise<T | null> {
  const endless = timeoutMs === Number.POSITIVE_INFINITY
  const unread = endless ? readerGone() : () => false
  const check = async () => (unread() ? process.exit(143) : ready())
  const immediate = await check()
  if (immediate !== null || timeoutMs <= 0) return immediate

  return new Promise<T | null>((resolve) => {
    let settled = false
    // A wait the agent or the person ends hands over nothing: an answer it took now would be lost.
    const onSignal = () => process.exit(143)
    const trigger = makeCoalescedRunner(check, () => settled, finish)
    const watchers = [dir].flat().flatMap((each) => tryWatchDir(each, trigger) ?? [])
    const fallback = setInterval(trigger, fallbackMs(endless, watchers.length > 0))
    const deadline = endless ? undefined : setTimeout(() => finish(null), timeoutMs)

    function finish(value: T | null) {
      if (settled) return
      settled = true
      for (const watcher of watchers) watcher.close()
      clearInterval(fallback)
      clearTimeout(deadline)
      process.off("SIGINT", onSignal)
      process.off("SIGTERM", onSignal)
      resolve(value)
    }

    process.once("SIGINT", onSignal)
    process.once("SIGTERM", onSignal)
    // Re-check once after attaching the watchers so a write right before watch() is never missed.
    trigger()
  })
}
