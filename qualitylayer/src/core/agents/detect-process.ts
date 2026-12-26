// Parent-process inspection to identify the nearest running native agent.

import type { Ctx, Env } from "../../ctx.ts"
import { windows } from "../platform.ts"
import { isLineText } from "../text-boundaries.ts"
import { recentWindowsProcesses, type WindowsProcess } from "../windows-processes.ts"
import { BINARIES, isNativeAgent, NATIVE_AGENTS, type NativeAgent } from "./ids.ts"

export type NearestAgent = { agent: NativeAgent; path: string | null }
type NativeMarker = { pid: number; agent: NativeAgent }

/** The agent a process name belongs to: `cursor-agent` is Cursor, `agy` is Antigravity. */
const agentOfProcess = (name: string): NativeAgent | null =>
  NATIVE_AGENTS.find((agent) => BINARIES[agent] === name) ?? null

export function nearestWindowsAgent(
  records: Pick<WindowsProcess, "pid" | "ppid" | "name">[],
  start: number,
  marker?: NativeMarker,
): NativeAgent | null {
  let pid = start
  for (let depth = 0; depth < 12 && pid > 0; depth++) {
    const row = records.find((record) => record.pid === pid)
    if (!row) break
    const name = row.name.toLowerCase().replace(/\.exe$/, "")
    const named = agentOfProcess(name)
    if (named !== null) return named
    if (marker?.pid === row.pid) return marker.agent
    pid = row.ppid
  }
  return null
}

function readNativeMarker(): NativeMarker | undefined {
  const native = process.env.QUALITYLAYER_AGENT
  const markedPid = Number(process.env.QUALITYLAYER_NATIVE_PID)
  return isNativeAgent(native) && Number.isSafeInteger(markedPid) && markedPid > 1
    ? { pid: markedPid, agent: native }
    : undefined
}

/** An agent installed as a script: `node …/bin/copilot`, and Pi by the package it runs from. */
function scriptAgent(pid: number, name: string): NativeAgent | null {
  if (name !== "node" && name !== "bun") return null
  const args = Bun.spawnSync(["ps", "-o", "args=", "-p", String(pid)])
    .stdout.toString()
    .slice(0, 8192)
  if (/@oh-my-pi[\\/]pi-coding-agent[\\/]/.test(args)) return "oh-my-pi"
  if (/[\\/]pi-coding-agent[\\/](?:dist[\\/])?cli\.[cm]?js(?:\s|$)/.test(args)) return "pi"
  return agentOfProcess(/^\S+\s+\S*\/bin\/([\w-]+)(?:\s|$)/.exec(args)?.[1] ?? "")
}

function matchUnixProcess(
  pid: number,
  path: string,
  marker: NativeMarker | undefined,
): NearestAgent | null {
  const name = path.split("/").pop() ?? ""
  const named = agentOfProcess(name)
  if (named !== null) return { agent: named, path }
  if (marker?.pid === pid) return { agent: marker.agent, path: null }
  const script = scriptAgent(pid, name)
  return script === null ? null : { agent: script, path: null }
}

function scanUnixParents(startPid: number, marker: NativeMarker | undefined): NearestAgent | null {
  let pid = startPid
  for (let depth = 0; depth < 12 && pid > 1; depth++) {
    const ps = Bun.spawnSync(["ps", "-o", "ppid=,comm=", "-p", String(pid)])
    const processLine = ps.stdout.toString().trim()
    const match = /^(\d+)\s+/.exec(processLine)
    if (ps.exitCode !== 0 || match === null) break
    const path = processLine.slice(match[0].length)
    if (!isLineText(path)) break
    const found = matchUnixProcess(pid, path, marker)
    if (found !== null) return found
    pid = Number(match[1])
  }
  return null
}

export type ParentProcess = { pid: number; agent: NativeAgent | null }

function unixParent(pid: number, marker: NativeMarker | undefined) {
  const ps = Bun.spawnSync(["ps", "-o", "ppid=,comm=", "-p", String(pid)])
  const line = ps.stdout.toString().trim()
  const parent = /^(\d+)\s+/.exec(line)
  if (ps.exitCode !== 0 || parent === null) return null
  const match = matchUnixProcess(pid, line.slice(parent[0].length), marker)
  const row: ParentProcess = { pid, agent: match?.agent ?? null }
  return { row, parent: Number(parent[1]), native: match?.path ? match.agent : null }
}

function windowsParent(
  records: Pick<WindowsProcess, "pid" | "ppid" | "name">[],
  pid: number,
  marker: NativeMarker | undefined,
) {
  const record = records.find((entry) => entry.pid === pid)
  if (!record) return null
  const named = agentOfProcess(record.name.toLowerCase().replace(/\.exe$/, ""))
  return {
    row: { pid, agent: named ?? (marker?.pid === pid ? marker.agent : null) },
    parent: record.ppid,
    native: named,
  }
}

/**
 * Every process above this command, nearest first, with the agent each one is; null when the system
 * does not tell. A command cannot rename these as it can its environment; one that an agent detached
 * from itself has no agent above it.
 */
export function parentProcesses(): ParentProcess[] | null {
  const marker = readNativeMarker()
  try {
    const records = windows ? recentWindowsProcesses()[0] : []
    const above: ParentProcess[] = []
    let pid = process.ppid
    let below: NativeAgent | null = null
    while (pid > 1 && above.length < 64 && !above.some((entry) => entry.pid === pid)) {
      const found = windows ? windowsParent(records, pid, marker) : unixParent(pid, marker)
      // Windows keeps the number of a parent that has ended; elsewhere a gap hides who is above it.
      if (found === null) return windows && above.length > 0 ? above : null
      // npm's launcher script starts the agent's own executable and waits: together they are one agent.
      if (found.native === null && found.row.agent === below) found.row.agent = null
      above.push(found.row)
      below = found.native
      pid = found.parent
    }
    return above.length > 0 ? above : null
  } catch {
    return null
  }
}

export type CallerCtx = { env: Pick<Env, "get">; processesAbove?: Ctx["processesAbove"] }

/** The processes above the command `ctx` stands for. */
export const processesAbove = (ctx: CallerCtx) => (ctx.processesAbove ?? parentProcesses)()

let nearestKnown: NearestAgent | null | undefined

/**
 * The closest parent process that is Claude Code or Codex, with the file it runs from when the
 * system tells (not on Windows), looked up once per process.
 */
export function nearestAgentInfo(): NearestAgent | null {
  if (nearestKnown !== undefined) return nearestKnown
  const pid = process.ppid
  const marker = readNativeMarker()
  if (windows) {
    const [records] = recentWindowsProcesses()
    const agent = nearestWindowsAgent(records, pid, marker)
    nearestKnown = agent ? { agent, path: null } : null
    return nearestKnown
  }
  try {
    nearestKnown = scanUnixParents(pid, marker)
  } catch {
    // A native sandbox may forbid process queries; executable discovery is optional.
    nearestKnown = null
  }
  return nearestKnown
}

export const nearestAgentProcess = (): NativeAgent | null => nearestAgentInfo()?.agent ?? null
