// The server's crash.log: one redacted plain line per failure a person never sees (a request that
// threw, a stray rejection, an uncaught exception). A secret, a document line or a rejected
// value's content must never reach it, and writing it must never be what fails.

import { appendFileSync, mkdirSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { trimLogSync } from "../core/home-caps.ts"
import { isUnderTempDir } from "../core/platform.ts"
import { VERSION } from "../core/version.ts"
import type { Ctx } from "../ctx.ts"

export const CRASH_LOG = "crash.log"
const CAP_BYTES = 256 * 1024
const MESSAGE_CHARS = 200
const FRAMES = 8

/** The App's own reasons for a line: it found its server gone, or could not start another. */
export const APP_CRASH_REASONS = ["server-gone", "ensure-failed"] as const
export type CrashKind =
  | "request"
  | "rejection"
  | "exception"
  | "task"
  /** A licence check that threw; it answered with its reason instead of blocking every screen. */
  | "licence"
  /** One part of the Setup page that threw; the page showed without it. */
  | "setup"
  | (typeof APP_CRASH_REASONS)[number]

const REDACTIONS: [RegExp, string][] = [
  [/\bBearer\s+\S+/gi, "…"],
  [/\b[\w-]*(?:token|key)=\S*/gi, "…"],
  [/"[^"]*"|`[^`]*`|(?<!\w)'[^']*'/g, "…"],
  [/[0-9a-f]{24,}/gi, "…"],
]

/** Text with secrets and anything in quotes replaced by `…`: a log line is read by people, not trusted. */
export function redact(text: string): string {
  return REDACTIONS.reduce((out, [pattern, to]) => out.replace(pattern, to), text).replace(
    /[A-Za-z0-9+/]{24,}={0,2}/g,
    (token) => (/\d/.test(token) ? "…" : token),
  )
}

/** The stack's `at <function> (<file>:<line>)` frames, home paths shortened to `~`. */
function framesOf(stack: string): string {
  const homes = [homedir(), process.env.HOME, process.env.USERPROFILE].filter(
    (dir): dir is string => dir !== undefined && dir.length > 1,
  )
  const frames: string[] = []
  for (const line of stack.split("\n")) {
    const match = line.match(/^\s*at (?:(.+?) \()?(.+?):(\d+)(?::\d+)?\)?$/)
    if (match === null) continue
    const file = homes.reduce((path, dir) => path.replaceAll(dir, "~"), match[2] as string)
    frames.push(`${match[1] ?? "<anonymous>"} (${file}:${match[3]})`)
    if (frames.length === FRAMES) break
  }
  return frames.join("; ")
}

/** What a line says of the failure: everything but when it happened and its frames. */
function factOf(kind: CrashKind, value: unknown): string {
  const error = value instanceof Error ? value : null
  const name = error === null ? typeof value : error.name.replace(/[^\w.$-]/g, "").slice(0, 60)
  const message =
    error === null
      ? "-"
      : (redact(String(error.message)).split("\n")[0] ?? "").slice(0, MESSAGE_CHARS)
  return ` ${kind} v${VERSION} ${process.platform}-${process.arch} ${name}: ${message} | `
}

/** Append one line to `<home>/crash.log`, cutting the file back first when it is over its cap. Never throws. */
export function crashLine(home: string, kind: CrashKind, value: unknown): void {
  try {
    const frames = value instanceof Error ? framesOf(String(value.stack ?? "")) : ""
    const line = `${new Date().toISOString()}${factOf(kind, value)}${frames}\n`
    const path = join(home, CRASH_LOG)
    mkdirSync(home, { recursive: true })
    trimLogSync(path, CAP_BYTES)
    appendFileSync(path, line, { mode: 0o600 })
  } catch {
    // A log that cannot be written costs the line, never the server.
  }
}

const written = new Set<string>()

/**
 * `crashLine` for a failure that every read meets again: skipped while the log still holds the same
 * fact, whichever process wrote it. Never throws.
 */
export function crashLineOnce(home: string, kind: CrashKind, value: unknown): void {
  try {
    const fact = factOf(kind, value)
    const key = `${home}\n${fact}`
    if (written.has(key)) return
    written.add(key)
    if (readFileSync(join(home, CRASH_LOG), "utf8").includes(fact)) return
  } catch {
    // No log yet: this is its first line.
  }
  crashLine(home, kind, value)
}

const fired = new Set<string>()

/**
 * Test-only trouble, read from `QUALITYLAYER_TEST_THROW` and only when the home is under the system
 * temp folder: `route:<path>` throws on that path, `rejection` starts an unhandled rejection and
 * `exception` throws from a timer, each once, on the next request.
 */
export function testFault(ctx: Ctx, at: "route" | "rejection" | "exception", route?: string): void {
  const wanted = ctx.env.get("QUALITYLAYER_TEST_THROW")
  if (wanted === undefined || wanted === "" || !isUnderTempDir(ctx.home)) return
  if (at === "route") {
    if (wanted === `route:${route}`) throw new Error("test route fault")
    return
  }
  if (wanted !== at || fired.has(at)) return
  fired.add(at)
  if (at === "rejection") void Promise.reject(new Error("test rejection token=abc123"))
  else
    setTimeout(() => {
      throw new Error("test exception")
    }, 0)
}
