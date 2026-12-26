// What a run that is blocked, stopped or waiting adds to the list of things for the person.

import { flowStepOf } from "../core/flow.ts"
import {
  intentReasonText,
  STOPPED_LABEL,
  stoppedByPerson,
  stoppedReason,
} from "../core/run/contracts.ts"
import type { TaskSummary } from "./api.ts"
import type { ForYouItem } from "./model.ts"
import type { RunWindow } from "./run-context.tsx"
import { runStatusText } from "./runs-api.ts"

export function blockedRunReason(run: RunWindow): string {
  const reason =
    intentReasonText(run.intent) || "The agent is blocked. Open its session to inspect the blocker."
  return ["stopped", "failed", "stopping"].includes(run.status)
    ? `${runStatusText(run)} · ${reason}`
    : reason
}

/** The build's agent stopped before its step was finished: lists say only that. */
export const buildStopped = (run: RunWindow | undefined): boolean =>
  stoppedReason(run?.intent) !== null

/** The person's own message ended it: said in the neutral tone, not as an alarm. */
export const buildStopAsked = (run: RunWindow): boolean =>
  stoppedByPerson(stoppedReason(run.intent))

export function blockedRecoveryItem(task: TaskSummary, run: RunWindow): ForYouItem {
  return {
    key: `task:${task.id}`,
    kind: "task",
    task: task.id,
    title: task.title,
    step: flowStepOf(task.stage) ?? "implement",
    since: Date.parse(run.intent?.armedAt ?? "") || task.waitingSince || task.created,
    action: { label: "Open agent", route: { view: "task", id: task.id, doc: null } },
    own: { task, group: undefined },
    agentIssue: {
      run: run.id,
      generation: run.generation,
      reason: buildStopped(run) ? STOPPED_LABEL : blockedRunReason(run),
      ...(buildStopped(run)
        ? { stopped: buildStopAsked(run) ? ("asked" as const) : ("early" as const) }
        : {}),
    },
  }
}

/** A permission request or a start-up question, in the words the sidebar row says. */
export function waitingAgentItem(task: TaskSummary, run: RunWindow): ForYouItem {
  const item = blockedRecoveryItem(task, run)
  return {
    ...item,
    step: flowStepOf(task.stage) ?? "plan",
    since: Date.parse(run.waitSince ?? run.updatedAt) || item.since,
    agentIssue: { run: run.id, generation: run.generation, reason: runStatusText(run) },
  }
}
