// Subprocess execution, isolated environment, and stage placement helpers for tool setup.

import { type ChildProcess, spawn } from "node:child_process"
import { cp, lstat, rm } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { endWithThisProcess, renameWithRetry, windows } from "../platform.ts"
import type { StagePlacement } from "./setup.ts"

/** A large new executable can be held by an on-access malware scan for many seconds. */
const PLACE_BUDGET_MS = 30_000

/** A folder rename, retried on Windows while something holds a file inside it. */
export function stageMove(deps: StagePlacement) {
  return (from: string, to: string) =>
    renameWithRetry(from, to, {
      rename: deps.rename,
      sleep: deps.sleep,
      windows: deps.windows ?? windows,
      budgetMs: PLACE_BUDGET_MS,
    })
}

/**
 * Moves a finished, verified stage folder to `dir`, which does not exist. On Windows an on-access
 * malware scanner can hold the just-written executable, and the rename is refused (EPERM, EACCES,
 * EBUSY): it is retried for about 30 s, then the stage is copied into place and removed. Elsewhere it
 * is one rename. Returns whether the copied stage could not be removed yet.
 */
export async function placeStage(
  stage: string,
  dir: string,
  deps: StagePlacement = {},
): Promise<{ stageLeft: boolean }> {
  const onWindows = deps.windows ?? windows
  try {
    await stageMove(deps)(stage, dir)
    return { stageLeft: false }
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code ?? ""
    if (
      !onWindows ||
      !["EPERM", "EACCES", "EBUSY"].includes(code) ||
      (await lstat(dir).catch(() => null)) !== null
    )
      throw cause
    try {
      await (
        deps.copy ??
        ((from: string, to: string) =>
          cp(from, to, { recursive: true, errorOnExist: true, force: false }))
      )(stage, dir)
    } catch {
      // `dir` did not exist before the copy and the setup lock is held: what is there is the partial copy.
      await rm(dir, { recursive: true, force: true }).catch(() => {})
      throw cause
    }
  }
  try {
    await rm(stage, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    return { stageLeft: false }
  } catch {
    return { stageLeft: true }
  }
}

type CommandBytesTail = [
  limit: number,
  cwd: string,
  env: Record<string, string>,
  timeoutMs?: number,
]

function stopChild(child: ChildProcess): void {
  try {
    if (!windows && child.pid !== undefined) process.kill(-child.pid, "SIGKILL")
    else child.kill("SIGKILL")
  } catch {
    // The owned child may already have exited.
  }
}

export async function commandBytes(
  program: string,
  args: string[],
  ...tail: CommandBytesTail
): Promise<Buffer> {
  const [limit, cwd, env, timeoutMs = 10_000] = tail
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, {
      cwd,
      detached: !windows,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...env, NO_COLOR: "1", QLTY_TELEMETRY: "off" },
    })
    const chunks: Buffer[] = []
    let size = 0
    let stderrSize = 0
    let failure: Error | undefined
    const fail = (message: string) => {
      failure = new Error(message)
      stopChild(child)
      // A program it left in a session of its own can hold the output open for good.
      child.stdout.destroy()
      child.stderr.destroy()
    }
    const forget = endWithThisProcess({ kill: () => stopChild(child) })
    const timer = setTimeout(() => fail("Qlty setup command exceeded its time budget"), timeoutMs)
    child.stdout.on("data", (part: Buffer) => {
      size += part.length
      if (size > limit) fail("Qlty setup command exceeded its output budget")
      else chunks.push(part)
    })
    child.stderr.on("data", (part: Buffer) => {
      stderrSize += part.length
      if (stderrSize > 16 * 1024) fail("Qlty setup command exceeded its diagnostic budget")
    })
    child.once("error", (error) => {
      failure = error
    })
    child.once("close", (code) => {
      clearTimeout(timer)
      forget()
      if (failure) reject(failure)
      else if (code !== 0) reject(new Error(`Qlty setup command exited with ${code}`))
      else resolve(Buffer.concat(chunks))
    })
  })
}

export function setupEnvironment(ctx: Ctx, cwd: string): Record<string, string> {
  const home = ctx.env.get("HOME") ?? ctx.env.get("USERPROFILE") ?? dirname(ctx.home)
  const env: Record<string, string> = {
    HOME: home,
    USERPROFILE: ctx.env.get("USERPROFILE") ?? home,
    QUALITYLAYER_HOME: ctx.home,
    PATH: windows ? (ctx.env.get("PATH") ?? "") : "/usr/bin:/bin",
    XDG_CONFIG_HOME: ctx.env.get("XDG_CONFIG_HOME") ?? join(home, ".config"),
    XDG_CACHE_HOME: ctx.env.get("XDG_CACHE_HOME") ?? join(home, ".cache"),
    XDG_DATA_HOME: ctx.env.get("XDG_DATA_HOME") ?? join(home, ".local", "share"),
    APPDATA: ctx.env.get("APPDATA") ?? join(home, "AppData", "Roaming"),
    LOCALAPPDATA: ctx.env.get("LOCALAPPDATA") ?? join(home, "AppData", "Local"),
    TMPDIR: ctx.env.get("TMPDIR") ?? cwd,
    TMP: ctx.env.get("TMP") ?? ctx.env.get("TMPDIR") ?? cwd,
    TEMP: ctx.env.get("TEMP") ?? ctx.env.get("TMPDIR") ?? cwd,
  }
  for (const name of ["SystemRoot", "SYSTEMROOT", "WINDIR", "LANG", "LC_ALL"]) {
    const value = ctx.env.get(name)
    if (value !== undefined) env[name] = value
  }
  return env
}
