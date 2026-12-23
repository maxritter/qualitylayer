// The App's updates, as the page sees them. The desktop shell checks every hour, downloads in the
// background and writes what it knows to <QualityLayer home>/update.json; the server reads that file
// and, when the person asks, leaves a request file the shell picks up within a second:
// update-request.json (install), update-check.json (check now), update-cancel.json (cancel the
// wait on Windows). Without the shell (a command-line install, a browser) there is no update.json.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { VERSION } from "../version.ts"
import { LATER_FOR_MS } from "./wait.ts"

export type UpdateState = "idle" | "downloading" | "ready" | "waiting" | "installing" | "failed"
export const UPDATE_STATES: UpdateState[] = [
  "idle",
  "downloading",
  "ready",
  "waiting",
  "installing",
  "failed",
]

export type UpdateInfo = {
  current: string
  available: string | null
  /** The GitHub release body as Markdown: `### New`, `### Fixed`, `### Good to know`. */
  notes: string | null
  /** A newer version that came out after this licence's updates ended; `available` is null then. */
  withheld?: { version: string; until: number }
  downloaded: boolean
  /** When the shell last checked (epoch ms), or null before the first check. */
  checkedAt: number | null
  state: UpdateState
  /** Windows: the running agent commands the install waits for. */
  waitingFor?: number
  /** Why the last update did not finish: `signature`, `network`, `download`, `install`. */
  error?: string
  /** Set for two minutes after an update: the version the App just updated to. */
  updated?: string
  /** The person chose Later for this version less than a day ago: the line and the bar stay hidden until then. */
  later: boolean
  /** Whether the shell wrote this at all: false on a command-line install or in a browser. */
  managed: boolean
}

export type UpdateRequest = "install" | "check" | "cancel"

const FILES: Record<UpdateRequest, string> = {
  install: "update-request.json",
  check: "update-check.json",
  cancel: "update-cancel.json",
}

export const updatePath = (ctx: Ctx) => join(ctx.home, "update.json")
export const requestPath = (ctx: Ctx, request: UpdateRequest) => join(ctx.home, FILES[request])
const laterPath = (ctx: Ctx) => join(ctx.home, "update-later.json")

const text = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null

/**
 * What Later put off, while its day lasts: a version that can be installed, or one the licence does
 * not cover. A file without an end time (an older App wrote it) has lapsed.
 */
async function postponed(ctx: Ctx): Promise<Pick<UpdateInfo, "available" | "withheld"> | null> {
  try {
    const file = JSON.parse(await ctx.fs.readFile(laterPath(ctx))) as {
      version?: unknown
      until?: unknown
      withheld?: unknown
    }
    const until = typeof file.until === "number" && Number.isFinite(file.until) ? file.until : 0
    const version = text(file.version)
    if (until <= ctx.clock.now() || version === null) return null
    return file.withheld === true
      ? { available: null, withheld: { version, until } }
      : { available: version }
  } catch {
    return null
  }
}

function withheldIn(value: unknown): UpdateInfo["withheld"] {
  if (typeof value !== "object" || value === null) return undefined
  const { version, until } = value as { version?: unknown; until?: unknown }
  return text(version) !== null && typeof until === "number" && Number.isFinite(until)
    ? { version: version as string, until }
    : undefined
}

/** What update.json says, or the plain "this version, nothing newer known" without it. */
export async function readUpdate(ctx: Ctx): Promise<UpdateInfo> {
  const later = await postponed(ctx)
  let file: Record<string, unknown> | null = null
  try {
    const parsed = JSON.parse(await ctx.fs.readFile(updatePath(ctx))) as unknown
    if (typeof parsed === "object" && parsed !== null) file = parsed as Record<string, unknown>
  } catch {
    file = null
  }
  if (file === null) {
    return {
      current: VERSION,
      available: null,
      notes: null,
      downloaded: false,
      checkedAt: null,
      state: "idle",
      later: false,
      managed: false,
    }
  }
  const available = text(file.available)
  const withheld = available === null ? withheldIn(file.withheld) : undefined
  const state = UPDATE_STATES.find((s) => s === file.state) ?? "idle"
  const waitingFor =
    typeof file.waitingFor === "number" && Number.isInteger(file.waitingFor) && file.waitingFor >= 0
      ? file.waitingFor
      : undefined
  return {
    current: text(file.current) ?? VERSION,
    available,
    notes: text(file.notes),
    ...(withheld === undefined ? {} : { withheld }),
    downloaded: file.downloaded === true,
    checkedAt:
      typeof file.checkedAt === "number" && Number.isFinite(file.checkedAt) ? file.checkedAt : null,
    state,
    ...(waitingFor !== undefined ? { waitingFor } : {}),
    ...(text(file.error) !== null ? { error: text(file.error) as string } : {}),
    ...(text(file.updated) !== null ? { updated: text(file.updated) as string } : {}),
    // Put off as out of the licence's reach, a version shows again once another year covers it.
    later:
      later !== null &&
      later.available === available &&
      later.withheld?.version === withheld?.version,
    managed: true,
  }
}

/** Ask the shell for something: `{"at": <ms>}`, written whole or not at all (the shell reads it each second). */
export async function requestUpdate(ctx: Ctx, request: UpdateRequest): Promise<void> {
  await ctx.fs.atomicWrite(
    requestPath(ctx, request),
    `${JSON.stringify({ at: ctx.clock.now() })}\n`,
  )
}

/** Later: hide the line and the bar for a day. A newer version than this one shows at once. */
export async function postponeUpdate(ctx: Ctx): Promise<boolean> {
  const { available, withheld } = await readUpdate(ctx)
  const version = available ?? withheld?.version
  if (version === undefined) return false
  const until = ctx.clock.now() + LATER_FOR_MS
  const put = { version, until, ...(available === null ? { withheld: true } : {}) }
  await ctx.fs.atomicWrite(laterPath(ctx), `${JSON.stringify(put)}\n`)
  return true
}
