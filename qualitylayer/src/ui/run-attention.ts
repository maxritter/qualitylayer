import { agentIdOf, shellStatus } from "../core/interaction-shell/status.ts"
import { stoppedReason } from "../core/run/contracts.ts"
import { agentsHold } from "../core/stop/drawing.ts"
import type { TaskSummary } from "./api.ts"
import { askingYou, autonomous, type ForYouItem, forYouIn } from "./model.ts"
import { type ManagedRunGroups, projectBuildGroups } from "./run-attention-groups.ts"
import {
  blockedRecoveryItem,
  blockedRunReason,
  buildStopAsked,
  buildStopped,
  waitingAgentItem,
} from "./run-attention-items.ts"
import type { RunWindow } from "./run-context.tsx"
import { preferredBuildRun, runTaskId, waitingRunFor } from "./runs-api.ts"

export { blockedRunReason, buildStopAsked, buildStopped, type ManagedRunGroups, projectBuildGroups }

function hasOpenTaskNeeds(task: TaskSummary): boolean {
  if (task.needs?.some((need) => need.state === "open" || need.state === "chosen")) return true
  if ((task.openItems ?? 0) > 0 || task.live?.question != null) return true
  return task.live?.needs.some((need) => need.state === "open") ?? false
}

/** The person's own decision or answer waits: it comes before what became of the agent. */
export function explicitAttention(task: TaskSummary): boolean {
  if (autonomous(task) || agentsHold(task, Date.now())) return false
  if (hasOpenTaskNeeds(task)) return true
  return task.gate?.decision === "pending" && !task.gate.settled
}

function isInactiveOrAttached(task: TaskSummary, now: number): boolean {
  if (task.archived || task.stage === "shipped" || task.stage === "abandoned" || task.handedBack)
    return true
  if (agentIdOf(task) !== null || task.action !== null) return true
  return (
    explicitAttention(task) || askingYou(task, now) || shellStatus(task, now).state === "stopped"
  )
}

function isActivePlanningRun(run: RunWindow, taskId: string): boolean {
  if (runTaskId(run) !== taskId || run.attention === "waiting") return false
  if (!["validated", "starting", "running"].includes(run.status)) return false
  if (run.purpose.kind === "new-task") return true
  return run.purpose.kind === "task" && run.purpose.phase === "planning"
}

const newestFirst = (a: RunWindow, b: RunWindow): number =>
  (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0) || b.generation - a.generation

/** The allocated task exists before its native planner has attached a task session. */
export function startingPlanningRun(
  runs: readonly RunWindow[],
  task: TaskSummary,
  now = Date.now(),
): RunWindow | undefined {
  if (isInactiveOrAttached(task, now)) return undefined
  return runs.filter((run) => isActivePlanningRun(run, task.id)).sort(newestFirst)[0]
}

/** The task this run's current session is blocked on or stopped at; null while it works. */
function heldTask({ intent, nativeSession }: RunWindow): string | null {
  if (!intent || !nativeSession || intent.nativeSession !== nativeSession) return null
  return intent.state === "blocked" || stoppedReason(intent) !== null ? intent.task : null
}

/** A newer task build supersedes an older blocker, including when its process has ended. */
export function blockedBuildRun(runs: readonly RunWindow[], task: string): RunWindow | undefined {
  const run = runs
    .filter(
      (run) => run.purpose.kind === "task" && run.purpose.task === task && runTaskId(run) === task,
    )
    .sort((a, b) => newestFirst(a, b) || b.id.localeCompare(a.id))[0]
  return run !== undefined && heldTask(run) === task ? run : undefined
}

/** The sentence the task's own page shows, while the agent's session still takes a message. */
export function stoppedBuildReason(runs: readonly RunWindow[], task: string): string | null {
  const run = blockedBuildRun(runs, task)
  return run?.status === "running" ? stoppedReason(run.intent) : null
}

function isLiveTaskStage(task: TaskSummary): boolean {
  return task.stage !== "shipped" && task.stage !== "abandoned" && task.handedBack === undefined
}

function resolveAttentionItem(
  item: ForYouItem,
  blocked: Map<string, RunWindow>,
  runs: readonly RunWindow[],
  now: number | undefined,
): ForYouItem[] {
  const { task } = item.own
  const asking = waitingRunFor(runs, task)
  // What holds the agent comes before an approval's words, as on the sidebar row.
  if (asking && isLiveTaskStage(task)) return [waitingAgentItem(task, asking)]
  if (startingPlanningRun(runs, task, now)) return []
  const issue = blocked.get(task.id)
  if (issue && !explicitAttention(task)) return [blockedRecoveryItem(task, issue)]
  if ((!preferredBuildRun(runs, task.id) && !issue) || task.action !== "implement") return [item]
  return explicitAttention(task) ? [{ ...item, action: { ...item.action, label: "Open" } }] : []
}

function collectBlockedMap(
  openTasks: readonly TaskSummary[],
  runs: readonly RunWindow[],
): Map<string, RunWindow> {
  const blocked = new Map<string, RunWindow>()
  for (const task of openTasks) {
    if (!isLiveTaskStage(task)) continue
    const run = blockedBuildRun(runs, task.id)
    if (run) blocked.set(task.id, run)
  }
  return blocked
}

export function runAttention(input: Parameters<typeof forYouIn>[0], runs: readonly RunWindow[]) {
  const waiting = new Set(
    runs.filter((run) => run.attention === "waiting").map((run) => runTaskId(run) ?? ""),
  )
  const base = forYouIn({ ...input, waiting })
  const blocked = collectBlockedMap(base.shell.open, runs)
  const items = base.items.flatMap((item) => resolveAttentionItem(item, blocked, runs, input.now))
  for (const task of base.shell.open) {
    if (!isLiveTaskStage(task) || items.some((item) => item.own.task.id === task.id)) continue
    const asking = waitingRunFor(runs, task)
    const issue = blocked.get(task.id)
    if (asking) items.push(waitingAgentItem(task, asking))
    else if (issue) items.push(blockedRecoveryItem(task, issue))
  }
  items.sort((a, b) => a.since - b.since)
  const managed: ManagedRunGroups = {
    planners: new Set(
      base.shell.open
        .filter((task) => startingPlanningRun(runs, task, input.now))
        .map((task) => task.id),
    ),
    builds: new Set(
      base.shell.open
        .filter(
          (task) =>
            isLiveTaskStage(task) && (preferredBuildRun(runs, task.id) || blocked.has(task.id)),
        )
        .map((t) => t.id),
    ),
    attention: new Set(items.map((item) => item.own.task.id)),
    blocked: new Set(blocked.keys()),
  }
  return {
    ...base,
    items,
    shell: projectBuildGroups(base.shell, managed),
    managed,
  }
}
