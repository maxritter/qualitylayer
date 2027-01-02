// The figures over a factory's recorded runs, and what each stage usually takes. The App's strip and
// `factory runs` read them here. Browser-safe.

import type { FactoryRunRow, FactoryStageUsage } from "../../factory-contracts.ts"
import { ownValue } from "../own-value.ts"
import { attemptMs, roundsBack } from "./rounds.ts"

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
}

/** What a stage usually takes across the runs that finished it; null until one has. */
export function usualStage(
  runs: readonly Pick<FactoryRunRow, "stageUsage">[],
  stageId: string,
): Omit<FactoryStageUsage, "cached"> | null {
  const seen = runs.flatMap((run) => ownValue(run.stageUsage, stageId) ?? [])
  if (seen.length === 0) return null
  const counted = seen.filter((usage) => usage.tokens > 0)
  return {
    ms: median(seen.map((usage) => usage.ms)),
    tokens: counted.length > 0 ? median(counted.map((usage) => usage.tokens)) : 0,
  }
}

/** Sums recorded attempt durations so the strip's median matches the table's "Took" column. */
export const runTotalDurationMs = ({ attempts }: Pick<FactoryRunRow, "attempts">): number =>
  attempts.reduce((sum, attempt) => sum + attemptMs(attempt), 0)

export type Figures = {
  runs: number
  /** Percent of the finished runs whose work never went back; null until one finished. */
  firstTimeRight: number | null
  /** Ways back per finished run; null until one finished. */
  rounds: number | null
  /** The median working time of a finished run; null until one finished. */
  medianMs: number | null
}

export function computeFigures(
  runs: readonly Pick<FactoryRunRow, "attempts" | "status">[],
): Figures {
  const completed = runs.filter((run) => run.status === "completed")
  const count = completed.length + runs.filter((run) => run.status === "failed").length
  const right = completed.filter(({ attempts }) => roundsBack(attempts) === 0).length
  const back = runs
    .filter(({ status }) => status === "completed" || status === "failed")
    .reduce((sum, { attempts }) => sum + roundsBack(attempts), 0)
  const took = completed.map(runTotalDurationMs).filter((ms) => ms > 0)
  return {
    runs: runs.length,
    firstTimeRight: count === 0 ? null : Math.round((right / count) * 100),
    rounds: count === 0 ? null : Math.round((back / count) * 10) / 10,
    medianMs: took.length > 0 ? median(took) : null,
  }
}
