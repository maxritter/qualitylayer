// One run as a line of the list an agent reads. The full record stays under `--run <id> --raw`.

import type { FactoryRunRow } from "../../factory-contracts.ts"
import { runTotalDurationMs } from "./figures.ts"
import { roundsBack } from "./rounds.ts"

export const RUN_STATUSES = [
  "starting",
  "running",
  "waiting-human",
  "blocked-recovery",
  "paused",
  "completed",
  "failed",
  "cancelled",
  "closed",
] as const

export type RunStatus = (typeof RUN_STATUSES)[number]

const ENDED = new Set<string>(["completed", "failed", "cancelled"])

/** Where the run stands: one whose task is archived or gone is closed wherever it stood. */
export const runStatus = (run: Pick<FactoryRunRow, "status" | "archived">): RunStatus =>
  run.archived && !ENDED.has(run.status) ? "closed" : run.status

export type RunSummary = {
  run: string
  task: string | null
  factory: string
  status: RunStatus
  stage: string
  rounds: number
  minutes: number
  started: string
}

export const summaryOf = (run: FactoryRunRow): RunSummary => ({
  run: run.runId,
  task: run.taskSlug,
  factory: run.factoryId,
  status: runStatus(run),
  stage: run.stage ?? run.executingStageId ?? run.status,
  rounds: roundsBack(run.attempts),
  minutes: Math.round(runTotalDurationMs(run) / 60_000),
  started: `${new Date(run.createdAt).toISOString().slice(0, 16)}Z`,
})
