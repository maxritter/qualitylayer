// The processes a round's agent starts: recorded while it works, and ended with it, or by the next tick when
// the round's process died. The folder is `<private folder>/<stage>`, with the agent's own folder `agent`
// in it and QualityLayer's notes about it beside that. A process that starts another through one that is
// gone within a look, and that also leaves the agent's folder, is not found; it stays in the sandbox.

import { readlinkSync, writeFileSync } from "node:fs"
import { readFile, realpath, rm } from "node:fs/promises"
import { join, sep } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { probe } from "../probe.ts"
import { type NativeProcess, nativeProcesses } from "../run/processes.ts"
import { MACOS_LSOF } from "../system-programs.ts"
import { forgetConversation } from "./round-agent-conversation.ts"

const linux = process.platform === "linux"
/** One look takes under a millisecond on a Mac; Linux reads a file for each process. */
const LOOK_MS = linux ? 1000 : 250
const PASSES = 5

/** The processes of one agent by their number, each with the moment it started, which no later one shares. */
type Started = Map<number, string>

const notes = (stageFolder: string) => join(stageFolder, "processes.json")
const listed = (): NativeProcess[] => {
  try {
    return nativeProcesses().filter(({ zombie, exiting }) => !zombie && !exiting)
  } catch {
    // The system does not say this time.
    return []
  }
}
const isOf = (started: Started, row: NativeProcess | undefined): boolean =>
  row !== undefined && started.get(row.pid) === row.nativeStart

/** Adds what the known ones started since: their children, and whatever is in a process group of theirs. */
function follow(started: Started, rows: readonly NativeProcess[]): void {
  const now = new Map(rows.map((row) => [row.pid, row]))
  for (let before = -1; before !== started.size; ) {
    before = started.size
    const known = rows.filter((row) => isOf(started, row))
    const groups = new Set(known.filter(({ pgid }) => started.has(pgid)).map(({ pgid }) => pgid))
    for (const row of rows)
      if (isOf(started, now.get(row.parent)) || groups.has(row.pgid))
        started.set(row.pid, row.nativeStart)
  }
}

/** The folder each process works in, as the system names it. */
async function foldersOf(pids: readonly number[]): Promise<Map<number, string>> {
  const found = new Map<number, string>()
  if (linux) {
    for (const pid of pids)
      try {
        found.set(pid, readlinkSync(`/proc/${pid}/cwd`))
      } catch {
        // It ended meanwhile.
      }
  } else if (pids.length > 0) {
    const { stdout } = await probe([MACOS_LSOF, "-a", "-d", "cwd", "-p", pids.join(","), "-Fpn"])
    let pid = 0
    for (const line of stdout.split("\n"))
      if (line.startsWith("p")) pid = Number(line.slice(1))
      else if (line.startsWith("n")) found.set(pid, line.slice(1))
  }
  return found
}

/**
 * Adds those whose parent was gone before a look: without one, started after the agent, and at work in the
 * private folder that was made for this agent alone.
 */
async function adopt(started: Started, stageFolder: string, since: number): Promise<void> {
  const folder = await realpath(join(stageFolder, "agent")).catch(() => null)
  if (folder === null) return
  const orphans = listed().filter(
    (row) =>
      row.parent === 1 &&
      row.uid === process.getuid?.() &&
      !isOf(started, row) &&
      Date.parse(`${row.processStart} UTC`) >= since - 1000,
  )
  const folders = await foldersOf(orphans.map(({ pid }) => pid))
  for (const { pid, nativeStart } of orphans) {
    const at = folders.get(pid) ?? ""
    if (at === folder || at.startsWith(`${folder}${sep}`)) started.set(pid, nativeStart)
  }
}

/** Ends them all, and what they start meanwhile. No other process is touched, whatever number it has. */
async function endAll(started: Started, stageFolder: string, since: number): Promise<void> {
  await adopt(started, stageFolder, since)
  for (let pass = 0; pass < PASSES; pass++) {
    const rows = listed()
    follow(started, rows)
    const alive = rows.filter((row) => isOf(started, row))
    if (alive.length === 0) return
    for (const { pid } of alive)
      try {
        process.kill(pid, "SIGKILL")
      } catch {
        // It ended meanwhile.
      }
    await Bun.sleep(50)
  }
}

/** Keeps track of what an agent starts while it works, also in a file, should the round's process die. */
export function followAgent(stageFolder: string, pid: number): { end(): Promise<void> } {
  const since = Date.now()
  const started: Started = new Map()
  const look = () => {
    const rows = listed()
    const before = started.size
    if (before === 0) {
      const agent = rows.find((row) => row.pid === pid)
      if (agent) started.set(pid, agent.nativeStart)
    }
    follow(started, rows)
    if (started.size > before)
      writeFileSync(notes(stageFolder), JSON.stringify({ since, started: [...started] }), {
        mode: 0o600,
      })
  }
  look()
  const timer = setInterval(look, LOOK_MS)
  return {
    async end() {
      clearInterval(timer)
      await endAll(started, stageFolder, since)
      await rm(notes(stageFolder), { force: true })
    },
  }
}

/** Ends the agent a dead round left at work, by the notes about it, with its record. */
export async function endLeftAgent(ctx: Ctx, stageFolder: string): Promise<void> {
  const text = await readFile(notes(stageFolder), "utf8").catch(() => null)
  if (text === null) return
  const { since, started } = JSON.parse(text) as { since: number; started: [number, string][] }
  await endAll(new Map(started), stageFolder, since)
  await forgetConversation(ctx, stageFolder)
}
