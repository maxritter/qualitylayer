// Ancestor process discovery for hook and CLI calls.

import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import agentsJson from "../agents/agents.json" with { type: "json" }
import { BINARIES } from "../agents/ids.ts"
import { windows } from "../platform.ts"
import { systemPs } from "../system-programs.ts"
import { recentWindowsProcesses } from "../windows-processes.ts"

/** The shells a hook may run under: the agent is the first parent that is none of these. */
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "fish", "ksh", "tcsh", "csh", "env"])

/** The process table is an OS boundary, injectable for parent-chain probes. */
export type ProcessProbe = {
  start: number
  parent(pid: number): { pid: number; name: string } | null
}

/** One row of `ps -o pid=,ppid=,comm=`: a process, its parent and its name. */
type PsRow = { pid: number; parent: number; name: string }

function processRow(line: string): PsRow | null {
  const match = /^(\d+)\s+(\d+)\s+(\S.*)$/.exec(line.trim())
  if (match === null) return null
  const pid = Number(match[1])
  const parent = Number(match[2])
  if (!Number.isSafeInteger(pid) || pid < 1 || !Number.isSafeInteger(parent) || parent < 0) {
    return null
  }
  return { pid, parent, name: match[3] as string }
}

/** `ps` from an OS-managed folder only, with the bounds every process question keeps. */
function runPs(args: string[]): string | null {
  const command = systemPs()
  if (command === null) return null
  const ps = spawnSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 200,
    killSignal: "SIGKILL",
    maxBuffer: 1024 * 1024,
  })
  if (ps.status !== 0 || ps.error || Buffer.byteLength(ps.stdout) > 1024 * 1024) return null
  return ps.stdout
}

function posixProcesses(): Map<number, { pid: number; name: string }> | null {
  try {
    const out = runPs(["-axo", "pid=,ppid=,comm="])
    if (out === null) return null
    const lines = out.trim().split("\n")
    if (lines.length > 32768) return null
    const records = new Map<number, { pid: number; name: string }>()
    for (const line of lines) {
      const row = processRow(line)
      if (row === null || records.has(row.pid)) return null
      records.set(row.pid, { pid: row.parent, name: row.name })
    }
    return records
  } catch {
    return null
  }
}

/**
 * One process of the OS, asked alone: `ps -p` on macOS and the BSDs, `/proc/<pid>/stat` on Linux,
 * which needs no process. The table of every process costs 30 ms and more on a busy Mac, and a walk
 * to an agent asks about two or three.
 */
function posixProcess(pid: number, procfs: boolean): PsRow | null {
  try {
    if (procfs) {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8")
      // `pid (name) state parent …`: the name may hold spaces and parentheses, so the last one closes it.
      const open = stat.indexOf("(")
      const close = stat.lastIndexOf(")")
      if (open < 1 || close < open || Number(stat.slice(0, open)) !== pid) return null
      const row = processRow(
        `${pid} ${stat.slice(close + 1).split(" ")[2]} ${stat.slice(open + 1, close)}`,
      )
      return row?.pid === pid ? row : null
    }
    const out = runPs(["-o", "pid=,ppid=,comm=", "-p", String(pid)])
    const lines = out?.trim().split("\n")
    const row = lines?.length === 1 ? processRow(lines[0] as string) : null
    return row?.pid === pid ? row : null
  } catch {
    return null
  }
}

/**
 * The same questions as `processProbe`, answered one process at a time. A walk stops at the first
 * agent, so most calls ask about two or three processes; a Linux walk starts none.
 */
export function lookupProbe(): ProcessProbe {
  if (windows) return processProbe()
  const procfs = process.platform === "linux" && existsSync("/proc/self/stat")
  return {
    start: process.ppid,
    parent: (pid) => {
      const row = posixProcess(pid, procfs)
      return row === null ? null : { pid: row.parent, name: row.name }
    },
  }
}

/** One discovery keeps one snapshot; the next call rechecks the live process names and parents. */
function processProbe(): ProcessProbe {
  let records: ReturnType<typeof posixProcesses> | undefined
  return {
    start: process.ppid,
    parent: (pid) => {
      if (windows) {
        const [windowsRecords] = recentWindowsProcesses()
        const record = windowsRecords.find((row) => row.pid === pid)
        return record === undefined ? null : { pid: record.ppid, name: record.name }
      }
      if (records === undefined) records = posixProcesses()
      return records?.get(pid) ?? null
    },
  }
}

/**
 * The agent above this process, found by asking about each process on the walk alone (`lookupProbe`).
 * What a hook or a workflow call does: they run on every prompt and tool call, and the table of every
 * process (the default probe of `agentProcess`) is most of what such a call costs on a busy Mac.
 */
export const ownAgentProcess = (): number | null => agentProcess(true, lookupProbe())

/**
 * A native agent ancestor, beyond shell and tool wrappers. An unverified parent cannot establish
 * that the session quit when a short-lived hook or check command exits.
 */
export function agentProcess(
  knownOnly = true,
  probe: ProcessProbe = processProbe(),
): number | null {
  let pid = probe.start
  if (pid <= 1) return null
  const seen = new Set<number>()
  for (let depth = 0; depth < 16 && pid > 1 && !seen.has(pid); depth++) {
    seen.add(pid)
    const parent = probe.parent(pid)
    if (parent === null) return knownOnly ? null : pid
    const name =
      parent.name
        .split(/[\\/]/)
        .pop()
        ?.replace(/^-/, "")
        .replace(/\.exe$/i, "")
        .toLowerCase() ?? ""
    if (Object.values(BINARIES).includes(name) || Object.hasOwn(agentsJson, name)) return pid
    if (!knownOnly && !SHELLS.has(name)) return pid
    pid = parent.pid
  }
  return knownOnly ? null : pid > 1 ? pid : null
}
