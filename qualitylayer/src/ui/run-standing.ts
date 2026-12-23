// Where a task stands on Home, for the factory pages that list the same task by its run: a run there
// says Needs you, Running or No agent exactly when Home does. The engine's own state stays with the run.

import type { TaskSummary } from "./api.ts"
import { collectHomeManagedRuns } from "./home-runs.ts"
import { endedChat } from "./model-attention.ts"
import { runAttention } from "./run-attention.ts"
import type { RunWindow } from "./run-context.tsx"
import { runTaskId } from "./runs-api.ts"

export type RunStanding = "you" | "running" | "idle" | "done" | "closed"

/** Every task's place on Home by its current run's id, or by its own id while it names no run. */
export function runStandings(
  tasks: TaskSummary[],
  windows: readonly RunWindow[],
  now = Date.now(),
): ReadonlyMap<string, RunStanding> {
  const { shell, items } = runAttention({ tasks, project: "", agent: "", now }, windows)
  const open = new Set(
    collectHomeManagedRuns(windows, tasks, "", "").map((window) => runTaskId(window) ?? ""),
  )
  const standings = new Map<string, RunStanding>()
  const put = (list: readonly TaskSummary[], standing: (task: TaskSummary) => RunStanding) => {
    for (const task of list) standings.set(task.runId ?? task.id, standing(task))
  }
  const over = (task: TaskSummary) => (task.stage === "abandoned" ? "closed" : "done")
  put(shell.archived, (task) => (task.stage === "shipped" ? "done" : "closed"))
  put(shell.shipped, over)
  put(shell.idle, (task) => (open.has(task.id) ? "running" : "idle"))
  put(
    shell.running.filter((task) => !endedChat(task, now)),
    () => "running",
  )
  put(
    items.map((item) => item.own.task),
    () => "you",
  )
  return standings
}
