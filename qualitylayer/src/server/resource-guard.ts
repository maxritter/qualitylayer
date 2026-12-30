// The server watches its own cost. On 2026-10-09 an installed server ran at 50 to 110% of a core and
// held 3 GB for hours, starting dozens of git processes a second, and nothing in it noticed. Every
// 30 seconds it now reads its own CPU time, memory and git process count from numbers it already
// has (no child process, no faster timer). Over budget for three samples in a row, it slows down:
// the page's events, the team poll and the pull request poll stretch (twice as far for each level,
// up to eight times), its caches are dropped, and one line says so in `server.log`. Calm for three
// samples in a row, it steps back one level. The judgement is a pure function so it is tested alone.

import { appendFileSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { clearConversationCache } from "../core/conversation/service.ts"
import { trimLogSync } from "../core/home-caps.ts"
import type { Ctx } from "../ctx.ts"
import { docCache } from "./doc-cache.ts"
import type { CachedGit } from "./git-cache.ts"
import { dropPullRequestCache } from "./pull-request-poll.ts"
import { dropUsageIndex } from "./usage.ts"

/** The limits a server may not stay above. Idle sits near 0; an agent at work stays far below. */
export type Budget = {
  /** Percent of one core, averaged over a sample. */
  cpuPercent: number
  rssBytes: number
  /** Git processes started per minute by the server's own reads. */
  gitPerMinute: number
}

export const BUDGET: Budget = {
  cpuPercent: 40,
  rssBytes: 1.5 * 1024 ** 3,
  gitPerMinute: 1_200,
}

export const SAMPLE_MS = 30_000
/** Consecutive samples over budget that make the server back off a level. */
export const OVER_SAMPLES = 3
/** Consecutive calm samples that let it step back one level. */
export const CALM_SAMPLES = 3
export const MAX_LEVEL = 3
/** A server counts as calm only well below its limits, so a back-off that works does not flap. */
const CALM_SHARE = 0.5
/** At most one line in the log per this long; the state still changes. */
export const LOG_GAP_MS = 10 * 60_000
/** The file the line goes to, in the QualityLayer home. */
export const SERVER_LOG = "server.log"

export type Sample = { cpuPercent: number; rssBytes: number; gitPerMinute: number }

export type GuardState = { level: number; over: number; calm: number }
export const START_STATE: GuardState = { level: 0, over: 0, calm: 0 }

export type Verdict = {
  state: GuardState
  /** What changed at this sample; null when the level stands. */
  change: "back-off" | "recover" | null
  /** Which limits the sample is over, by name. */
  over: string[]
}

/** How far the page's events and the polls stretch at a level: 1, 2, 4, 8. */
export const stretchOf = (level: number): number => 2 ** Math.max(0, Math.min(level, MAX_LEVEL))

/** The limits a sample is over. */
export function overBudget(sample: Sample, budget: Budget = BUDGET): string[] {
  const over: string[] = []
  if (sample.cpuPercent > budget.cpuPercent) over.push("cpu")
  if (sample.rssBytes > budget.rssBytes) over.push("memory")
  if (sample.gitPerMinute > budget.gitPerMinute) over.push("git")
  return over
}

/** Whether a sample is well inside every limit. */
export function isCalm(sample: Sample, budget: Budget = BUDGET): boolean {
  return (
    sample.cpuPercent <= budget.cpuPercent * CALM_SHARE &&
    sample.rssBytes <= budget.rssBytes * CALM_SHARE &&
    sample.gitPerMinute <= budget.gitPerMinute * CALM_SHARE
  )
}

/**
 * The next state after one sample. A sample over budget counts toward backing off; a calm one
 * toward stepping back; one in between counts for neither and breaks both runs.
 */
export function judge(state: GuardState, sample: Sample, budget: Budget = BUDGET): Verdict {
  const over = overBudget(sample, budget)
  if (over.length > 0) {
    const run = state.over + 1
    if (run >= OVER_SAMPLES && state.level < MAX_LEVEL)
      return { state: { level: state.level + 1, over: 0, calm: 0 }, change: "back-off", over }
    return { state: { level: state.level, over: run, calm: 0 }, change: null, over }
  }
  if (isCalm(sample, budget)) {
    const run = state.calm + 1
    if (run >= CALM_SAMPLES && state.level > 0)
      return { state: { level: state.level - 1, over: 0, calm: 0 }, change: "recover", over }
    return { state: { level: state.level, over: 0, calm: run }, change: null, over }
  }
  return { state: { level: state.level, over: 0, calm: 0 }, change: null, over }
}

/** The pace the page's events and the polls keep; the guard changes it, they read it. */
export class Pace {
  factor = 1
}

/** Whether a line may be written now, given when the last one was. */
export const mayLog = (now: number, lastLogAt: number | null, gap: number = LOG_GAP_MS): boolean =>
  lastLogAt === null || now - lastLogAt >= gap

export type GuardDeps = {
  now(): number
  /** CPU time this process has used so far, in microseconds (user plus system). */
  cpuMicros(): number
  rssBytes(): number
  /** Git processes the server has started so far. */
  gitSpawns(): number
  /** Forget what the server keeps only to be quick: answers, stamps. */
  dropCaches(): void
  log(line: string): void
}

const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`

/** The one line a change leaves in the log. */
export function describe(verdict: Verdict, sample: Sample): string {
  const what =
    verdict.change === "back-off"
      ? "backing off"
      : verdict.state.level === 0
        ? "back to normal"
        : "easing off"
  return `resource guard: ${what} (level ${verdict.state.level}, pages and polls ${stretchOf(verdict.state.level)}x slower): cpu ${Math.round(sample.cpuPercent)}%, memory ${mb(sample.rssBytes)}, git ${Math.round(sample.gitPerMinute)}/min${verdict.over.length > 0 ? `, over: ${verdict.over.join(", ")}` : ""}`
}

/**
 * The guard's step, one call per sample. The first call only takes the baseline; every later one
 * judges the time since the one before.
 */
export function createGuard(deps: GuardDeps, pace: Pace, budget: Budget = BUDGET) {
  let state = START_STATE
  let at = deps.now()
  let cpu = deps.cpuMicros()
  let git = deps.gitSpawns()
  let lastLogAt: number | null = null
  let announced = false
  return {
    get state() {
      return state
    },
    tick(): Verdict | null {
      const now = deps.now()
      const elapsed = now - at
      // A tick that comes at once (a clock step, a test) has nothing to measure.
      if (elapsed < 1_000) return null
      const cpuNow = deps.cpuMicros()
      const gitNow = deps.gitSpawns()
      const sample: Sample = {
        cpuPercent: ((cpuNow - cpu) / 1000 / elapsed) * 100,
        rssBytes: deps.rssBytes(),
        gitPerMinute: ((gitNow - git) / elapsed) * 60_000,
      }
      at = now
      cpu = cpuNow
      git = gitNow
      const verdict = judge(state, sample, budget)
      state = verdict.state
      pace.factor = stretchOf(state.level)
      if (verdict.change === "back-off") deps.dropCaches()
      // A back-off is written at most once in the gap. A step back is written only after a line
      // that told of a back-off, so the log never says "back to normal" of what it never reported.
      if (verdict.change === "back-off" && mayLog(now, lastLogAt)) {
        lastLogAt = now
        announced = true
        deps.log(describe(verdict, sample))
      } else if (verdict.change === "recover" && announced) {
        announced = state.level > 0
        deps.log(describe(verdict, sample))
      }
      return verdict
    },
  }
}

/** Start the guard on the real process; returns the stop function. */
export function startResourceGuard(ctx: Ctx, git: CachedGit, pace: Pace): () => void {
  const guard = createGuard(
    {
      now: () => Date.now(),
      cpuMicros: () => {
        const { user, system } = process.cpuUsage()
        return user + system
      },
      rssBytes: () => process.memoryUsage.rss(),
      gitSpawns: () => git.spawns(),
      dropCaches: () => {
        git.dropCaches()
        docCache.clear()
        clearConversationCache()
        dropPullRequestCache()
        dropUsageIndex()
        // A collection now, not at the runtime's leisure: the memory is what is over.
        Bun.gc(true)
      },
      log: (line) => {
        const path = join(ctx.home, SERVER_LOG)
        try {
          mkdirSync(ctx.home, { recursive: true })
          trimLogSync(path, 64 * 1024)
          appendFileSync(path, `${new Date().toISOString()} ${line}\n`, { mode: 0o600 })
        } catch {
          // A log that cannot be written costs the line, never the server.
        }
        console.error(line)
      },
    },
    pace,
  )
  const timer = setInterval(() => {
    try {
      guard.tick()
    } catch {
      // The check must never be what brings the server down.
    }
  }, SAMPLE_MS)
  timer.unref()
  return () => clearInterval(timer)
}
