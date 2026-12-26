// What a factory's recorded runs say about it: how a stage usually goes, and the strip above Runs.
import { tokenWords } from "../../core/cost/labels.ts"
import { ownValue } from "../../core/own-value.ts"
import type { FactoryRunRow, FactoryStageUsage } from "../../factory-contracts.ts"
import { formatDuration, plural } from "./factory-format.ts"

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
}

/** What a stage usually takes across the runs that finished it; null until one has. */
export function usualStage(
  runs: readonly FactoryRunRow[],
  stageId: string,
): FactoryStageUsage | null {
  const seen = runs.flatMap((run) => ownValue(run.stageUsage, stageId) ?? [])
  if (seen.length === 0) return null
  const counted = seen.filter((usage) => usage.tokens > 0)
  return {
    ms: median(seen.map((usage) => usage.ms)),
    tokens: counted.length > 0 ? median(counted.map((usage) => usage.tokens)) : 0,
  }
}

export function stageTelemetrySummary(
  runs: readonly FactoryRunRow[],
  stageId: string,
): string | null {
  const usual = usualStage(runs, stageId)
  if (!usual) return null
  const checkFails = runs
    .flatMap((run) => run.attempts)
    .filter((attempt) => attempt.stageId === stageId)
    .flatMap((attempt) => Object.values(attempt.telemetry.checkOutcomes))
    .filter((outcome) => outcome === "failed").length
  return [
    `usually ${formatDuration(usual.ms)}`,
    ...(usual.tokens > 0 ? [`${tokenWords(usual.tokens)} tokens`] : []),
    ...(checkFails > 0 ? [plural(checkFails, "check failure")] : []),
  ].join(" · ")
}

export type FactoryTelemetryStrip = {
  runCount: number
  firstPassPct: number
  avgFixRounds: string
  medianDuration: string
}

/** Sums recorded attempt durations so the strip median matches the table's "Took" column. */
export function runTotalDurationMs(run: FactoryRunRow): number {
  return run.attempts.reduce((sum, a) => sum + (a.durationMs ?? 0), 0)
}

export function computeTelemetryStrip(
  runs: readonly FactoryRunRow[],
): FactoryTelemetryStrip | null {
  if (runs.length < 3) return null
  let firstPass = 0
  let totalFixRounds = 0
  const durations: number[] = []

  for (const run of runs) {
    const fixUsed = Object.values(run.returnBudgetsUsed ?? {}).reduce((sum, n) => sum + n, 0)
    totalFixRounds += fixUsed
    if (fixUsed === 0 && run.status !== "failed") firstPass += 1
    if (run.status === "completed") {
      const dur = runTotalDurationMs(run)
      if (dur > 0) durations.push(dur)
    }
  }
  return {
    runCount: runs.length,
    firstPassPct: Math.round((firstPass / runs.length) * 100),
    avgFixRounds: (totalFixRounds / runs.length).toFixed(1),
    medianDuration: durations.length > 0 ? formatDuration(median(durations)) : "—",
  }
}
