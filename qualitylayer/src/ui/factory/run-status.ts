// What a factory's run says to a person: its task's place on Home while the task is open, and the
// engine's own state for everything else (a schedule's run, an earlier run, a finished one).
import type { FactoryRunRow } from "../../factory-contracts.ts"
import type { RunStanding } from "../run-standing.ts"
import { humanRunStatus, type RunTone, runStatusTone } from "./factory-helpers.ts"

export type ShownStatus = FactoryRunRow["status"] | "no-agent" | "closed"
/** A run as the pages list it, with the status they show, count and filter by. */
export type ShownRun = FactoryRunRow & { shown: ShownStatus }

const ENDED = new Set<FactoryRunRow["status"]>(["completed", "cancelled", "failed"])

/** What Home's place for the task means here, where the engine knows nothing nearer. */
const STANDING_STATUS: Partial<Record<RunStanding, ShownStatus>> = {
  done: "completed",
  closed: "closed",
  running: "running",
}

function shownStatus(run: FactoryRunRow, standing: RunStanding | undefined): ShownStatus {
  const engine = run.waitingOnHuman ? "waiting-human" : run.status
  if (run.automationRun) return run.automationRun.status
  if (standing === undefined) return engine
  if (standing === "you") return "waiting-human"
  // The engine knows more about a run that ended, or that stopped on something, than "not running".
  if (ENDED.has(engine)) return engine
  const stopped = engine === "blocked-recovery" || engine === "paused"
  return STANDING_STATUS[standing] ?? (stopped ? engine : "no-agent")
}

export function shownRuns(
  runs: readonly FactoryRunRow[],
  standings: ReadonlyMap<string, RunStanding> | undefined,
): ShownRun[] {
  return runs.map((run) => ({
    ...run,
    shown: shownStatus(run, standings?.get(run.runId) ?? standings?.get(run.taskId ?? "")),
  }))
}

export function shownWord(run: ShownRun): string {
  if (run.shown === "no-agent") return "No agent"
  if (run.shown === "closed") return "Closed"
  return humanRunStatus(run.shown)
}

export function shownTone(run: ShownRun): RunTone {
  if (run.shown === "no-agent") return "todo"
  if (run.shown === "closed") return "past"
  return runStatusTone({ ...run, status: run.shown })
}

/** How many runs wait for the person. */
export const countWaiting = (runs: readonly ShownRun[]): number =>
  runs.filter((run) => run.shown === "waiting-human").length
