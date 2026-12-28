// Antigravity plan limits from `agy usage --json`: 5-hour and weekly quota windows.
// Runs only on explicit refresh, turn-end staleness, or visible automatic cadence; cached on disk.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { agentBinary, configuredBinary } from "../agents/binary.ts"
import { findAgentBinary, PASSED } from "../install/agents-found.ts"
import { pickEnv } from "../platform.ts"
import {
  type AntigravityReport,
  asRecord,
  holdsNoPlan,
  parseAntigravityUsage,
  signedOut,
  unanswered,
} from "./antigravity-usage-parse.ts"
import { runBounded } from "./bounded-run.ts"
import { isLimitCause, notInstalled } from "./window.ts"

export { type AntigravityReport, parseAntigravityUsage }

export const ANTIGRAVITY_USAGE_ARGS = ["usage", "--json"]
export const ANTIGRAVITY_USAGE_TIMEOUT_MS = 20_000
export const ANTIGRAVITY_REFRESH_MIN_MS = 60_000
export const ANTIGRAVITY_VISIBLE_REFRESH_MS = 5 * 60_000
export const ANTIGRAVITY_STALE_MS = 30 * 60_000
export const ANTIGRAVITY_STALE_BUSY_MS = 10 * 60_000
export const ANTIGRAVITY_BUSY_PERCENT = 80
export const ANTIGRAVITY_NOT_READ = "Antigravity's limits have not been read yet"

export type AntigravityLimits = {
  cached(ctx: Ctx): Promise<AntigravityReport | null>
  refresh(ctx: Ctx): Promise<AntigravityReport>
  turnEnded(ctx: Ctx): Promise<boolean>
  automatic?(ctx: Ctx): Promise<boolean>
}

type StoredReading = { at: number; report: AntigravityReport }

const readingFile = (ctx: Ctx) => join(ctx.home, "limits", "antigravity-reading.json")

/** Run `agy usage --json` once with a bounded timeout and return structured 5h & weekly limits. */
export async function askAntigravity(
  ctx: Ctx,
  timeoutMs: number = ANTIGRAVITY_USAGE_TIMEOUT_MS,
): Promise<AntigravityReport> {
  const configured = await configuredBinary(ctx, "antigravity")
  const executable =
    (await agentBinary(ctx, "antigravity")) ??
    (configured === "" ? await findAgentBinary(ctx, "antigravity") : null)
  if (executable === null) return configured === "" ? notInstalled("antigravity") : unanswered()
  const cwd = join(ctx.home, "limits", "antigravity-usage")
  await ctx.fs.mkdir(cwd)
  const output = await runBounded(executable, ANTIGRAVITY_USAGE_ARGS, {
    cwd,
    env: pickEnv(ctx.env, PASSED),
    timeoutMs,
  })
  if (output === null) return unanswered()
  if (/please sign in/i.test(`${output.stdout}\n${output.stderr}`)) return signedOut()
  return output.code === 0 ? parseAntigravityUsage(output.stdout, ctx.clock.now()) : unanswered()
}

async function readStored(ctx: Ctx): Promise<StoredReading | null> {
  try {
    const value = asRecord(JSON.parse(await ctx.fs.readFile(readingFile(ctx))))
    const report = asRecord(value?.report)
    if (typeof value?.at !== "number" || report === null) return null
    if (typeof report.reason === "string")
      return isLimitCause(report.cause)
        ? { at: value.at, report: { reason: report.reason, cause: report.cause } }
        : null
    if (typeof report.at !== "number" || !Array.isArray(report.windows)) return null
    return { at: value.at, report: report as unknown as AntigravityReport }
  } catch {
    return null
  }
}

async function persist(ctx: Ctx, reading: StoredReading): Promise<void> {
  try {
    await ctx.fs.mkdir(join(ctx.home, "limits"))
    await ctx.fs.atomicWrite(readingFile(ctx), JSON.stringify(reading))
  } catch {
    // Keep the reading in memory even if the cache write fails.
  }
}

const isBusy = (reading: StoredReading): boolean =>
  "windows" in reading.report &&
  reading.report.windows.some((window) => window.usedPercent >= ANTIGRAVITY_BUSY_PERCENT)

const staleAfterTurn = (reading: StoredReading | null, now: number): boolean =>
  reading === null ||
  (!holdsNoPlan(reading.report) &&
    now - reading.at >= (isBusy(reading) ? ANTIGRAVITY_STALE_BUSY_MS : ANTIGRAVITY_STALE_MS))

class KeptAntigravityLimits implements AntigravityLimits {
  private held: StoredReading | null | undefined
  private pending: Promise<AntigravityReport> | null = null
  private lastRun = Number.NEGATIVE_INFINITY

  constructor(private readonly ask: (ctx: Ctx) => Promise<AntigravityReport>) {}

  private async load(ctx: Ctx): Promise<StoredReading | null> {
    if (this.held === undefined) this.held = await readStored(ctx)
    return this.held
  }

  private async run(ctx: Ctx): Promise<AntigravityReport> {
    const before = await this.load(ctx)
    const now = ctx.clock.now()
    const since = Math.max(this.lastRun, before?.at ?? Number.NEGATIVE_INFINITY)
    const wait = holdsNoPlan(before?.report) ? ANTIGRAVITY_STALE_MS : ANTIGRAVITY_REFRESH_MIN_MS
    if (now - since >= wait) {
      this.lastRun = now
      const report = await this.ask(ctx).catch(unanswered)
      if (!("cause" in report && report.cause === "failed") || before === null) {
        this.held = { at: ctx.clock.now(), report }
        await persist(ctx, this.held)
      }
    }
    return this.held?.report ?? unanswered()
  }

  async cached(ctx: Ctx): Promise<AntigravityReport | null> {
    return (await this.load(ctx))?.report ?? null
  }

  refresh(ctx: Ctx): Promise<AntigravityReport> {
    this.pending ??= this.run(ctx).finally(() => {
      this.pending = null
    })
    return this.pending
  }

  async turnEnded(ctx: Ctx): Promise<boolean> {
    const asking = staleAfterTurn(await this.load(ctx), ctx.clock.now())
    if (asking) await this.refresh(ctx)
    return asking
  }

  async automatic(ctx: Ctx): Promise<boolean> {
    const before = await this.load(ctx)
    if (holdsNoPlan(before?.report)) return false
    const since = Math.max(this.lastRun, before?.at ?? Number.NEGATIVE_INFINITY)
    if (ctx.clock.now() - since < ANTIGRAVITY_VISIBLE_REFRESH_MS) return false
    await this.refresh(ctx)
    return true
  }
}

export const antigravityLimits = (
  ask: (ctx: Ctx) => Promise<AntigravityReport> = askAntigravity,
): AntigravityLimits => new KeptAntigravityLimits(ask)
