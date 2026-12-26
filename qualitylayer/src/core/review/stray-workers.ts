// Cursor's headless `agent -p` starts a `worker-server` for the workspace that outlives the review:
// detached, parent pid 1, its socket under ~/.cursor/projects. One is left behind by every Cursor
// review QualityLayer starts (e2e cursor out, 2026-10-22), against the resource budget (children
// reaped). The review's own process group does not hold it, so after the review ends this finds the
// workers of that review's folder and stops them. Reads `ps` once and the folder of each candidate
// only; POSIX only, and a failure to look leaves everything as it was.

import { spawnSync } from "node:child_process"
import { readlinkSync, realpathSync } from "node:fs"
import { platform } from "node:os"
import { MACOS_LSOF, systemPs } from "../system-programs.ts"

export type Process = { pid: number; ppid: number; args: string }

export type StrayDeps = {
  processes(): Process[]
  /** The folder a process works in, or null when it cannot be read. */
  folderOf(pid: number): string | null
  stop(pid: number): void
}

const realFolder = (path: string): string => {
  try {
    return realpathSync.native(path)
  } catch {
    return path
  }
}

/** Orphaned Cursor worker servers working in `folder`. */
export function strayWorkers(
  processes: readonly Process[],
  folderOf: (pid: number) => string | null,
  folder: string,
): number[] {
  const want = realFolder(folder)
  return processes
    .filter(
      (p) =>
        p.ppid === 1 && /\bworker-server\b/.test(p.args) && /cursor-agent|\/cursor\//i.test(p.args),
    )
    .filter((p) => {
      const at = folderOf(p.pid)
      return at !== null && realFolder(at) === want
    })
    .map((p) => p.pid)
}

function listProcesses(): Process[] {
  const ps = systemPs()
  if (ps === null) return []
  const run = spawnSync(ps, ["-axo", "pid=,ppid=,args="], {
    encoding: "utf8",
    timeout: 5000,
  })
  if (run.status !== 0) return []
  return run.stdout.split("\n").flatMap((line) => {
    const row = line.trim().match(/^(\d+)\s+(\d+)\s+(\S.*)$/)
    return row === null ? [] : [{ pid: Number(row[1]), ppid: Number(row[2]), args: row[3] ?? "" }]
  })
}

function folderOfProcess(pid: number): string | null {
  if (platform() === "linux") {
    try {
      return readlinkSync(`/proc/${pid}/cwd`)
    } catch {
      return null
    }
  }
  const run = spawnSync(MACOS_LSOF, ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], {
    encoding: "utf8",
    timeout: 5000,
  })
  if (run.status !== 0) return null
  const line = run.stdout.split("\n").find((row) => row.startsWith("n"))
  return line === undefined ? null : line.slice(1)
}

const REAL: StrayDeps = {
  processes: listProcesses,
  folderOf: folderOfProcess,
  stop(pid) {
    try {
      process.kill(pid, "SIGTERM")
    } catch {
      return
    }
    // A worker that ignores the polite stop is ended after a moment.
    setTimeout(() => {
      try {
        process.kill(pid, "SIGKILL")
      } catch {}
    }, 1000).unref()
  },
}

/** Stop the Cursor worker servers a finished review left in `folder`; the pids it stopped. */
export function stopStrayWorkers(folder: string, deps: StrayDeps = REAL): number[] {
  if (deps === REAL && platform() === "win32") return []
  try {
    const found = strayWorkers(deps.processes(), deps.folderOf, folder)
    for (const pid of found) deps.stop(pid)
    return found
  } catch {
    return []
  }
}
