// Codex file-holder liveness helpers (Windows & Unix lsof).

import { realpathSync, statSync } from "node:fs"
import { windows } from "../platform.ts"
import { runCmd } from "../process-info.ts"
import { windowsFileHolders } from "../windows-processes.ts"

export type Holders = Map<string, [number, string][]>

function canon(path: string | null | undefined): string | null {
  if (!path) return path ?? null
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

function collectExistingPaths(paths: (string | null | undefined)[]): {
  existing: string[]
  seen: Set<string>
  error: string | null
} {
  const existing: string[] = []
  const seen = new Set<string>()
  for (const path of paths) {
    if (!path) continue
    const key = canon(path) as string
    if (seen.has(key)) continue
    try {
      statSync(path)
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "ENOENT") continue
      return { existing, seen, error: `cannot inspect ${path}: ${(cause as Error).message}` }
    }
    existing.push(path)
    seen.add(key)
  }
  return { existing, seen, error: null }
}

function windowsCodexHolders(existing: string[]): [Holders, boolean, string | null] {
  const out: Holders = new Map()
  const [holders, codex, error] = windowsFileHolders(existing)
  if (error !== null) return [out, false, error]
  for (const [path, pids] of holders) {
    const list: [number, string][] = [...pids]
      .filter((pid) => codex.has(pid))
      .map((pid) => [pid, "codex"])
    if (list.length > 0) out.set(canon(path) as string, list)
  }
  return [out, true, null]
}

function resolveLsofScope(): string[] | null {
  const [found, stdout, stderr] = runCmd(
    ["pgrep", ...(process.platform === "linux" ? [] : ["-a"]), "-i", "codex"],
    { timeoutMs: 2000 },
  )
  if (found === 1 && stdout.trim() === "" && stderr.trim() === "") return null
  const pids = stdout.trim().split(/\s+/)
  const validPids =
    found === 0 && stderr.trim() === "" && pids.every((pid) => /^\d+$/.test(pid) && Number(pid) > 0)
  return validPids ? ["-a", "-p", pids.join(",")] : ["-a", "-c", "/codex/i"]
}

function recordLsofPath(
  out: Holders,
  seen: Set<string>,
  entry: { pid: number; cmd: string; value: string },
): void {
  const base = (entry.cmd.split("/").pop() ?? "").toLowerCase()
  const key = canon(entry.value) as string
  if (!base.includes("codex") || !seen.has(key)) return
  const list = out.get(key) ?? []
  list.push([entry.pid, entry.cmd])
  out.set(key, list)
}

function parseLsofHolders(stdout: string, seen: Set<string>): Holders {
  const out: Holders = new Map()
  let pid: number | null = null
  let cmd = ""
  for (const line of stdout.split("\n")) {
    if (line === "") continue
    const tag = line[0]
    const value = line.slice(1)
    if (tag === "p") {
      const parsed = Number.parseInt(value, 10)
      pid = Number.isNaN(parsed) ? null : parsed
      cmd = ""
    } else if (tag === "c") cmd = value
    else if (tag === "n" && pid !== null) recordLsofPath(out, seen, { pid, cmd, value })
  }
  return out
}

function unixCodexHolders(
  existing: string[],
  seen: Set<string>,
): [Holders, boolean, string | null] {
  const scope = resolveLsofScope()
  if (scope === null) return [new Map(), true, null]
  const descriptors = process.platform === "darwin"
  const [code, stdout, stderr] = runCmd(
    [
      "lsof",
      ...(descriptors ? ["-b", "-w"] : []),
      "-n",
      "-P",
      ...scope,
      "-F",
      "pcn",
      ...(descriptors ? [] : ["--", ...existing]),
    ],
    { timeoutMs: 20_000 },
  )
  if (code !== 0 && !(code === 1 && stderr.trim() === ""))
    return [new Map(), false, stderr.trim() || stdout.trim() || `lsof exited ${code}`]
  return [parseLsofHolders(stdout, seen), true, null]
}

export function lsofHoldersChecked(
  paths: (string | null | undefined)[],
): [Holders, boolean, string | null] {
  const { existing, seen, error } = collectExistingPaths(paths)
  if (error !== null) return [new Map(), false, error]
  if (existing.length === 0) return [new Map(), true, null]
  return windows ? windowsCodexHolders(existing) : unixCodexHolders(existing, seen)
}
