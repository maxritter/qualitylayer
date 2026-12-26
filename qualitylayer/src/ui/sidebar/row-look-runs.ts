import { type LiveRow, type LiveRowState, liveRow } from "../../core/interaction-shell/status.ts"
import { agentName } from "../../core/live/liveness.ts"
import { STOPPED_LABEL } from "../../core/run/contracts.ts"
import { plannerExited } from "../../core/run/planner-exit.ts"
import type { TaskSummary } from "../api.ts"
import type { StatusRow } from "../live-status.ts"
import { runsOutside } from "../outside.ts"
import { blockedBuildRun, startingPlanningRun } from "../run-attention.ts"
import type { RunWindow } from "../run-context.tsx"
import { preferredBuildRun, runStatusText, taskAgentRuns, waitingRunFor } from "../runs-api.ts"
import { needsLine } from "./needs-line.ts"
import type { RowGroup } from "./project-model.ts"
import type { RowLook, RowMark } from "./row-look.ts"

/** The states that replace a workflow row under Your turn: it asks something, or the agent stopped. */
const OVER_WORKFLOW: readonly LiveRowState[] = ["needs", "asks", "stopped-early", "stopped"]

/** The mark, the row's `data-state` and the sub line's tone of each live state. */
const SESSION_LOOK: Record<
  LiveRowState,
  { mark: RowMark; state: string; tone: StatusRow["tone"] }
> = {
  starting: { mark: "agent", state: "starting", tone: null },
  working: { mark: "agent", state: "working", tone: null },
  needs: { mark: "you", state: "waits-for-you", tone: "amb" },
  asks: { mark: "you", state: "waits-for-you", tone: "amb" },
  turn: { mark: "done", state: "your-turn", tone: null },
  quiet: { mark: "quiet", state: "quiet", tone: null },
  "stopped-early": { mark: "stop", state: "stopped", tone: "red" },
  stopped: { mark: "open", state: "stopped", tone: null },
}

export function liveSession(input: {
  task: TaskSummary
  group: RowGroup
  interaction: boolean
  blocked: boolean
  prWords: string | null
  now: number
}): LiveRow | null {
  const { task, group, interaction, blocked, prWords, now } = input
  if (!interaction || prWords !== null || task.archived || blocked) return null
  const row = liveRow(task, now)
  if (row === null) return null
  const oneStep = task.type === "chat" || task.type === "review"
  return group === "you" && !oneStep && !OVER_WORKFLOW.includes(row.state) ? null : row
}

export function sessionRowLook(
  task: TaskSummary,
  build: RunWindow | undefined,
  session: LiveRow,
): RowLook {
  const look = SESSION_LOOK[session.state]
  const stopped = session.state === "stopped"
  // A Chat you stopped is neutral ("ended"); a stopped task has the stop mark and red words.
  const neutral = task.type === "chat" || task.type === "review"
  return {
    build,
    mark: stopped && !neutral ? "stop" : look.mark,
    title: session.line,
    sub: needsLine(session),
    state: stopped && neutral ? "ended" : look.state,
    tone: stopped && !neutral ? "red" : look.tone,
    live: null,
    session,
  }
}

/** A task that still takes a build session: open, not handed back. */
export const takesBuild = (task: TaskSummary): boolean =>
  !task.archived &&
  task.stage !== "shipped" &&
  task.stage !== "abandoned" &&
  task.handedBack === undefined

/** The build window of a task, and whether it is blocked. */
export function buildOf(
  task: TaskSummary,
  runs: readonly RunWindow[],
  now: number,
): { build: RunWindow | undefined; blocked: boolean } {
  if (!takesBuild(task)) return { build: undefined, blocked: false }
  const blocked = blockedBuildRun(runs, task.id)
  const build = blocked ?? preferredBuildRun(runs, task.id) ?? startingPlanningRun(runs, task, now)
  return { build, blocked: blocked !== undefined }
}

/** A managed planner's recorded exit outweighs its last heartbeat. */
export function stoppedPlanner(
  task: TaskSummary,
  runs: readonly RunWindow[],
): RunWindow | undefined {
  if (task.stage !== "plan" || task.type === "chat" || runsOutside(task)) return undefined
  const signals = task.live?.signals
  const run = taskAgentRuns(runs, task.id).find((candidate) => !candidate.pendingFresh)
  const now = { session: signals?.sessionId, agent: signals?.agent ?? task.session?.agent }
  return run !== undefined && plannerExited(run, now) ? run : undefined
}

export function waitingRunLook(
  task: TaskSummary,
  runs: readonly RunWindow[],
  prWords: string | null,
): RowLook | null {
  if (task.archived || prWords !== null) return null
  const waitingRun = waitingRunFor(runs, task)
  if (!waitingRun) return null
  const line = runStatusText(waitingRun)
  return {
    build: waitingRun,
    mark: "you",
    title: line,
    sub: line,
    state: "waits-for-you",
    tone: "amb",
    live: null,
    session: null,
  }
}

/** A stop the person asked for looks like a Chat they stopped: neutral, with the empty ring. */
export function buildStoppedLook(build: RunWindow, asked: boolean): RowLook {
  return {
    build,
    mark: asked ? "open" : "stop",
    title: STOPPED_LABEL,
    sub: STOPPED_LABEL,
    state: asked ? "ended" : "stopped",
    tone: asked ? null : "red",
    live: null,
    session: null,
  }
}

export function plannerStoppedLook(planner: RunWindow): RowLook {
  const line = `${agentName(planner.agent)} stopped · Continue`
  return {
    build: undefined,
    mark: "stop",
    title: line,
    sub: line,
    state: "stopped",
    tone: "red",
    live: null,
    session: null,
  }
}
