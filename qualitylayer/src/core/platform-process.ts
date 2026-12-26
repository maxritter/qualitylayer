// Child process lifecycle and file rename/retire retry helpers.

import { spawnSync } from "node:child_process"
import { rename, rm } from "node:fs/promises"
import { hideChildWindows, installSpawnRecorder, withHiddenWindow } from "./platform-spawn.ts"
import { removeAfterExit, windowsSystemCommand } from "./platform-windows.ts"

export { hideChildWindows, installSpawnRecorder, withHiddenWindow }

const windows = process.platform === "win32"

type OwnedChild = Pick<Bun.Subprocess, "kill">
/** Each child, and whether this process's own shutdown ends it in its own way. */
const liveChildren = new Map<OwnedChild, boolean>()
let childrenHooked = false

function endLiveChildren({ leaveToShutdown = false } = {}): void {
  for (const [child, endedByShutdown] of [...liveChildren]) {
    if (leaveToShutdown && endedByShutdown) continue
    liveChildren.delete(child)
    try {
      child.kill("SIGKILL")
    } catch {
      // already gone
    }
  }
}

/**
 * A child process does not end with the process that started it (a browser stays on, headless,
 * for days). Registers one this process started so that it is ended when this process exits and
 * when it is told to stop with SIGTERM, SIGINT or SIGHUP: alone on the signal, the process is then
 * stopped the way the signal would have stopped it; another listener (a server's own shutdown)
 * decides how the process ends. A child that shutdown ends itself (`endedByShutdown`) is left to it
 * until the process exits. Returns the call that forgets the child once it has exited.
 */
export function endWithThisProcess(child: OwnedChild, endedByShutdown = false): () => void {
  liveChildren.set(child, endedByShutdown)
  if (!childrenHooked) {
    childrenHooked = true
    process.on("exit", () => endLiveChildren())
    for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
      const stop = () => {
        const alone = process.listenerCount(signal) === 1
        endLiveChildren({ leaveToShutdown: !alone })
        if (alone) {
          process.off(signal, stop)
          process.kill(process.pid, signal)
        }
      }
      // First in line: a shutdown listening with `once` is off the list by the time it has run.
      process.prependListener(signal, stop)
    }
  }
  return () => {
    liveChildren.delete(child)
  }
}

export async function settlesWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work.then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), ms)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** Reap only the child created by this caller, with bounded escalation. */
export async function stopOwnedSubprocess(
  child: Pick<Bun.Subprocess, "kill" | "exited">,
  gracefulClose?: () => void,
) {
  if (await settlesWithin(child.exited, 0)) return
  if (gracefulClose) {
    try {
      gracefulClose()
    } catch {
      // A disconnected control socket still requires owned-process cleanup.
    }
    if (await settlesWithin(child.exited, 2000)) return
  }
  const signal = async (kind?: "SIGKILL") => {
    try {
      child.kill(kind)
    } catch (error) {
      if (!(await settlesWithin(child.exited, 100))) throw error
    }
  }
  await signal()
  if (await settlesWithin(child.exited, 2000)) return
  await signal("SIGKILL")
  if (!(await settlesWithin(child.exited, 3000)))
    throw new Error("The owned process did not exit after SIGKILL")
}

const BUSY_CODES = new Set(["EBUSY", "EPERM", "EACCES"])

/**
 * Rename a file that a virus scanner, the loader or a just-exited process may hold for a moment:
 * on Windows, EBUSY/EPERM/EACCES are retried with a short backoff (about 5 s in all) before the
 * last error is thrown. Elsewhere it is a plain rename.
 */
export async function renameWithRetry(
  from: string,
  to: string,
  options: {
    rename?: (from: string, to: string) => Promise<void>
    sleep?: (ms: number) => Promise<void>
    windows?: boolean
    budgetMs?: number
  } = {},
): Promise<void> {
  const move = options.rename ?? rename
  const retry = options.windows ?? windows
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const budget = options.budgetMs ?? 5_000
  let waited = 0
  for (let delay = 50; ; delay = Math.min(delay * 2, 500)) {
    try {
      return await move(from, to)
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException).code
      if (!retry || code === undefined || !BUSY_CODES.has(code) || waited >= budget) throw cause
      await sleep(delay)
      waited += delay
    }
  }
}

/**
 * Delete `path`. On Windows a file that a running program holds (an App install's launcher, which
 * waits for the CLI running `uninstall`) cannot be deleted, and Bun may report the refusal as
 * EFAULT, EBUSY or EPERM; but it can be renamed. Then it is moved to `retired` (same volume,
 * outside any folder being removed) and deleted once its holder has exited.
 */
export async function removeFileOrRetire(
  path: string,
  retired: string,
  deps: {
    remove?: (path: string) => Promise<void>
    rename?: (from: string, to: string) => Promise<void>
    schedule?: (path: string) => void
    sleep?: (ms: number) => Promise<void>
    windows?: boolean
  } = {},
): Promise<"removed" | "retired"> {
  const remove = deps.remove ?? ((target: string) => rm(target, { force: true }))
  try {
    await remove(path)
    return "removed"
  } catch (cause) {
    if (!(deps.windows ?? windows)) throw cause
    try {
      await renameWithRetry(path, retired, {
        rename: deps.rename,
        sleep: deps.sleep,
        windows: true,
      })
    } catch {
      throw cause
    }
    ;(deps.schedule ?? removeAfterExit)(retired)
    return "retired"
  }
}

/** Kill only the known child's process tree when a reviewer times out. */
export function killProcessTree(pid: number): void {
  if (windows) {
    const result = spawnSync(
      windowsSystemCommand("taskkill.exe"),
      ["/PID", String(pid), "/T", "/F"],
      {
        windowsHide: true,
        stdio: "ignore",
      },
    )
    if (result.status !== 0) throw new Error(`could not stop process ${pid}`)
  } else process.kill(-pid, "SIGKILL")
}
