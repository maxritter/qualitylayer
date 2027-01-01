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
  /** Percent of the runs whose work never went back. */
  firstTimeRight: number
  /** Ways back per run. */
  rounds: number
  /** The median working time of a finished run; null until one finished. */
  medianMs: number | null
}

export function computeFigures(
  runs: readonly Pick<FactoryRunRow, "attempts" | "status">[],
): Figures {
  const back = runs.map(({ attempts }) => roundsBack(attempts))
  const right = runs.filter((run, index) => back[index] === 0 && run.status !== "failed").length
  const took = runs
    .filter((run) => run.status === "completed")
    .map(runTotalDurationMs)
    .filter((ms) => ms > 0)
  const count = Math.max(1, runs.length)
  return {
    runs: runs.length,
    firstTimeRight: Math.round((right / count) * 100),
    rounds: Math.round((back.reduce((sum, n) => sum + n, 0) / count) * 10) / 10,
    medianMs: took.length > 0 ? median(took) : null,
  }
}
