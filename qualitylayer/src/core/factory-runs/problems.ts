// What keeps going wrong in a factory: the reasons its runs went back or stopped, counted, and the
// figures before and after a version of the factory or a date.

import type { FactoryRunRow } from "../../factory-contracts.ts"
import { computeFigures } from "./figures.ts"
import { roundReason, sentBack, versionOf } from "./rounds.ts"

export type Problem = { why: string; stage: string; count: number; runs: string[] }

const MOST = 8
const EXAMPLES = 5

/** "3 tests failed" and "5 tests failed" are the same problem. */
const alike = (why: string): string => why.toLowerCase().replace(/\d+/g, "#")

export function problemsIn(runs: readonly FactoryRunRow[]): Problem[] {
  const seen = new Map<string, Problem>()
  for (const run of runs) {
    for (const [index, attempt] of run.attempts.entries()) {
      const stopped = attempt.status === "blocked-recovery"
      if (!sentBack(run.attempts, index) && !stopped) continue
      const why = roundReason(run.attempts, index)?.why
      if (!why) continue
      const key = `${attempt.stageId}\n${alike(why)}`
      const problem = seen.get(key) ?? { why, stage: attempt.stageId, count: 0, runs: [] }
      problem.count += 1
      if (!problem.runs.includes(run.runId)) problem.runs.push(run.runId)
      seen.set(key, problem)
    }
  }
  return [...seen.values()]
    .toSorted((a, b) => b.runs.length - a.runs.length || b.count - a.count)
    .slice(0, MOST)
    .map((problem) => ({ ...problem, runs: problem.runs.slice(0, EXAMPLES) }))
}

function figuresOf(runs: readonly FactoryRunRow[]) {
  const { firstTimeRight, rounds, medianMs } = computeFigures(runs)
  return {
    runs: runs.length,
    first_time_right: runs.length > 0 ? firstTimeRight : null,
    rounds: runs.length > 0 ? rounds : null,
    minutes: medianMs === null ? null : Math.round(medianMs / 60_000),
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

/** When `since` began: the day itself, or the first run on that version of the factory's files. */
function startOf(runs: readonly FactoryRunRow[], since: string): number | null {
  if (DATE.test(since)) {
    const at = Date.parse(since)
    return Number.isNaN(at) ? null : at
  }
  const own = runs.filter((run) => versionOf(run)?.startsWith(since))
  return own.length > 0 ? Math.min(...own.map((run) => run.createdAt)) : null
}

export const versionsIn = (runs: readonly FactoryRunRow[]): string[] => [
  ...new Set(runs.flatMap((run) => versionOf(run) ?? [])),
]

/** Null for a `since` that is neither a date nor a version any run had. */
export function problemsOf(factory: string, runs: readonly FactoryRunRow[], since?: string) {
  const all = { factory, ...figuresOf(runs), problems: problemsIn(runs) }
  if (since === undefined) return { ...all, before: null, after: null }
  const start = startOf(runs, since)
  if (start === null) return null
  const half = (own: readonly FactoryRunRow[]) => ({
    ...figuresOf(own),
    problems: problemsIn(own).slice(0, 3),
  })
  return {
    ...all,
    before: half(runs.filter((run) => run.createdAt < start)),
    after: half(runs.filter((run) => run.createdAt >= start)),
  }
}
