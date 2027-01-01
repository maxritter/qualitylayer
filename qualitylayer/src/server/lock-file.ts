import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { readFileSync, unlinkSync } from "node:fs"
import { chmod } from "node:fs/promises"
import { join } from "node:path"
import { ownerOnlyFile } from "../core/platform.ts"
import { type NativeProcess, nativeProcess } from "../core/run/processes.ts"
import { pidAlive, selfCommand } from "../core/self.ts"
import type { Ctx } from "../ctx.ts"
import { Sessions } from "./sessions.ts"

/**
 * `version` is the CLI that started the server, `build` its identity (the executable's content) and
 * `exe` the program it runs from.
 */
export type Lock = {
  pid: number
  port: number
  token: string
  started: number
  version: string
  build: string
  exe: string
  /** The first port the server tried; it differs from `port` when that one was taken. */
  wanted?: number
}

export function lockPath(ctx: Ctx): string {
  return join(ctx.home, "cockpit.lock")
}

function isLockShape(lock: Partial<Lock>): lock is Lock {
  if (typeof lock.pid !== "number" || typeof lock.port !== "number") return false
  return (
    typeof lock.version === "string" &&
    typeof lock.build === "string" &&
    typeof lock.exe === "string"
  )
}

export async function readLock(ctx: Ctx): Promise<Lock | null> {
  const path = lockPath(ctx)
  if (!(await ctx.fs.exists(path))) return null
  try {
    const lock = JSON.parse(await ctx.fs.readFile(path)) as Partial<Lock>
    return isLockShape(lock) ? lock : null
  } catch {
    return null
  }
}

function isLiveIdentity(
  identity: NativeProcess | null,
  pid: number,
  uid: number | undefined,
): boolean {
  if (identity === null || identity.pid !== pid) return false
  if (uid !== undefined && identity.uid !== uid) return false
  return identity.nativeStart !== "" && !identity.zombie && !identity.exiting
}

/** The lock of a server that is actually running, or null. */
export async function liveLock(
  ctx: Ctx,
  readProcess?: (pid: number) => NativeProcess | null,
): Promise<Lock | null> {
  const lock = await readLock(ctx)
  if (lock === null) return null
  if (process.platform === "win32" && readProcess === undefined)
    return pidAlive(lock.pid) ? lock : null
  const identity = (readProcess ?? nativeProcess)(lock.pid)
  return isLiveIdentity(identity, lock.pid, process.getuid?.()) ? lock : null
}

/**
 * The Cockpit's access token, kept across restarts so a page left open keeps
 * working: made once, owner-only, like the lock. Delete the file to rotate it.
 */
export async function cockpitToken(ctx: Ctx): Promise<string> {
  const path = join(ctx.home, "cockpit.token")
  if (await ctx.fs.exists(path)) {
    const kept = (await ctx.fs.readFile(path)).trim()
    if (/^[A-Za-z0-9_-]{24,}$/.test(kept)) {
      ownerOnlyFile(path)
      return kept
    }
  }
  const token = randomBytes(24).toString("base64url")
  await ctx.fs.mkdir(ctx.home)
  await ctx.fs.writeFile(path, `${token}\n`, { mode: 0o600 })
  await chmod(path, 0o600).catch(() => {})
  return token
}

export async function writeLock(ctx: Ctx, lock: Lock): Promise<void> {
  await ctx.fs.mkdir(ctx.home)
  await ctx.fs.writeFile(lockPath(ctx), `${JSON.stringify(lock, null, 2)}\n`, { mode: 0o600 })
  // The token in the lock is what lets a page approve gates: owner-only.
  await chmod(lockPath(ctx), 0o600).catch(() => {})
}

export async function clearLock(ctx: Ctx, pid: number): Promise<void> {
  const lock = await readLock(ctx)
  if (lock !== null && lock.pid === pid) await ctx.fs.remove(lockPath(ctx))
}

/**
 * `clearLock` without waiting, for a process that is about to exit. A lock it cannot remove names
 * a dead pid, which `liveLock` already counts as no server. Never throws.
 */
export function clearLockSync(home: string, pid: number): void {
  try {
    const path = join(home, "cockpit.lock")
    if ((JSON.parse(readFileSync(path, "utf8")) as Lock).pid === pid) unlinkSync(path)
  } catch {
    // Missing, damaged or not ours: nothing to remove.
  }
}

/** The page's plain address: it carries no key. A browser pairs once through `qualitylayer app`. */
export function cockpitUrl(lock: Pick<Lock, "port">, taskId?: string): string {
  const route = taskId !== undefined ? `#/task/${encodeURIComponent(taskId)}` : ""
  return `http://127.0.0.1:${lock.port}/${route}`
}

/** A call to the running server with the key, for the CLI's own use; null when it does not answer. */
async function callServer(
  lock: Lock,
  path: string,
  init: RequestInit,
  timeoutMs = 3000,
): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch(`http://127.0.0.1:${lock.port}${path}`, {
      ...init,
      headers: { "x-qualitylayer-token": lock.token, "content-type": "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    })
    return response.ok ? ((await response.json()) as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * A reusable local link: its pairing capability replaces the server key in the address. Forget
 * browsers or a new server identity revokes it; `remember` keeps that browser signed in for
 * 30 days. Null when the server does not answer.
 */
export async function pairingUrl(
  lock: Lock,
  options: { route?: string; remember?: boolean; inApp?: boolean; browser?: boolean } = {},
): Promise<string | null> {
  // The server saves the pairing file before it answers, and on Windows that runs icacls twice while
  // the server waits. A loaded hosted runner made `app` give up here after 10 s (exit 1).
  const made = await callServer(
    lock,
    "/api/pair",
    { method: "POST", body: JSON.stringify({ remember: options.remember === true }) },
    30_000,
  )
  if (typeof made?.code !== "string") return null
  const route = options.route === undefined ? "" : `#/${options.route}`
  const destination =
    options.inApp === true ? "?in=app" : options.browser === true ? "?in=browser" : ""
  return `http://127.0.0.1:${lock.port}/pair/${made.code}${destination}${route}`
}

/** End every paired browser's cookie, in the running server and in the file it keeps. */
export async function forgetBrowsers(ctx: Ctx): Promise<boolean> {
  const lock = await liveLock(ctx)
  if (lock === null) {
    await new Sessions(ctx).forget()
    return true
  }
  return (await callServer(lock, "/api/sessions", { method: "DELETE" })) !== null
}

/**
 * How long a start waits for the new server's lock. The wait ends when the lock appears. A compiled
 * server on a loaded Windows machine took longer than 4 s to write it, and `app ensure` then answered
 * "could not be started" (the nightly, twice).
 */
const SERVER_START_WAIT_MS = process.platform === "win32" ? 20_000 : 4000

/** The lock of the server that is live within `waitMs`, looked for every 100 ms; null when none is. */
export async function waitForLock(ctx: Ctx, waitMs: number): Promise<Lock | null> {
  for (let i = 0; i < waitMs / 100; i++) {
    await ctx.clock.sleep(100)
    const lock = await liveLock(ctx)
    if (lock !== null) return lock
  }
  return null
}

/** Ephemeral Claude Code session vars that must not leak from a caller session into the long-lived Cockpit daemon. */
const CLAUDE_SESSION_VARS = new Set([
  "CLAUDECODE",
  "CLAUDE_PID",
  "CLAUDE_EFFORT",
  "CLAUDE_PLUGIN_DATA",
])
const CLAUDE_PROXY_SESSION_VARS = new Set([
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
])

/** Build the detached server's environment without ephemeral Claude Code child-session overrides. */
export function serverEnv(ctx: Ctx, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const fromClaudeSession = (base.CLAUDECODE ?? "") !== ""
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined) continue
    if (CLAUDE_SESSION_VARS.has(key) || key.startsWith("CLAUDE_CODE_")) continue
    if (fromClaudeSession && CLAUDE_PROXY_SESSION_VARS.has(key)) continue
    env[key] = value
  }
  env.HOME = ctx.env.get("HOME") ?? base.HOME ?? ""
  env.QUALITYLAYER_HOME = ctx.home
  return env
}

/**
 * Spawn the server and wait for its lock, `waitMs` at most; null when it never wrote one. Without a
 * `port` it takes the one the setting or QUALITYLAYER_PORT names.
 */
export async function startServer(
  ctx: Ctx,
  port: number | undefined,
  waitMs = SERVER_START_WAIT_MS,
): Promise<Lock | null> {
  try {
    const [command, ...args] = selfCommand([
      "serve",
      ...(port !== undefined ? ["--port", String(port)] : []),
    ])
    // Detached with its own session, so closing the agent's terminal does not take the Cockpit down.
    const child = spawn(command as string, args, {
      cwd: ctx.home,
      detached: true,
      windowsHide: true,
      stdio: "ignore",
      env: serverEnv(ctx),
    })
    child.unref()
  } catch {
    return null
  }
  return waitForLock(ctx, waitMs)
}
