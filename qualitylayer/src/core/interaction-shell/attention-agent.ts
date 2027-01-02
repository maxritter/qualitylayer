// What the agent itself needs the person for: a prompt in its terminal, or word that did not reach it.

import type { TaskAttention } from "../../interaction/contracts.ts"
import { livenessOf } from "../live/liveness.ts"
import { STARTUP_PROMPT_LINES } from "../run/startup-prompt.ts"
import { type AttentionTaskInput, openBatchCount, sinceOf } from "./attention-task.ts"

export function terminalAttention(task: AttentionTaskInput, now: number): TaskAttention | null {
  if (task.startupPrompt !== undefined) {
    return {
      kind: "startup-prompt",
      summary: STARTUP_PROMPT_LINES[task.startupPrompt],
      actionLabel: "Open terminal",
      target: { surface: "terminal" },
      urgent: "amber",
      since: sinceOf(task, now),
    }
  }
  const signals = task.live?.signals ?? null
  if (signals !== null) {
    const lv = livenessOf(signals, now)
    if (lv.state === "permission") {
      const detail = signals.tool?.words
        ? `Permission · ${signals.tool.words}`
        : "Permission needed in Terminal"
      return {
        kind: "permission",
        summary: detail,
        actionLabel: "Open terminal",
        target: { surface: "terminal" },
        urgent: "amber",
        since: lv.at,
      }
    }
  }
  return null
}

const UNDELIVERED_WAKE_DELAY_MS = 15_000

const WAKE_LABELS: Readonly<Record<string, string>> = {
  "gate-approved": "Plan approval waiting for agent",
  "gate-changes": "Change request waiting for agent",
  "answers-ready": "Your answers waiting for agent",
  "feedback-batch": "Your feedback waiting for agent",
  "need-resolved": "Resolved prerequisite waiting for agent",
  "pull-request": "Pull request waiting for agent",
  "jira-sync": "Jira update waiting for agent",
  "review-done": "Review result waiting for agent",
}

const PAST_PLAN_STAGES = new Set(["verify", "shipped", "abandoned"])

function isStalePlanWake(task: AttentionTaskInput, trigger: string): boolean {
  if (trigger !== "gate-approved") return false
  if (PAST_PLAN_STAGES.has(task.stage)) return true
  return task.stage === "implement" && task.action !== "implement"
}

/** It takes the word up between two steps of its own work; one that waits for the person does not. */
function worksNow(task: AttentionTaskInput, now: number): boolean {
  const signals = task.live?.signals ?? null
  if (signals === null || signals.tool?.waits !== undefined) return false
  return livenessOf(signals, now).state === "working"
}

export function undeliveredWakeAttention(
  task: AttentionTaskInput,
  now: number,
): TaskAttention | null {
  const wake = task.pendingWake
  if (!wake || isStalePlanWake(task, wake.trigger)) return null
  // The run waits on the person again, so the agent has gone on from the last gate's decision.
  if (wake.trigger === "factory-gate" && task.factoryRun?.status === "waiting-human") return null
  // A failed fresh-build launch has no queued continue wake (count === 0): let Start build surface instead.
  if (wake.count === 0 && wake.trigger === "gate-approved" && task.action === "implement")
    return null
  const failed = Boolean(wake.error)
  const stale = wake.count > 0 && now - wake.since >= UNDELIVERED_WAKE_DELAY_MS
  // The person still answers: the agent goes on once it has every answer of the batch.
  const answering = wake.trigger === "answers-ready" && !wake.more && openBatchCount(task) > 0
  if (!failed && (!stale || answering || worksNow(task, now))) return null
  return {
    kind: "undelivered-wake",
    summary: wake.error ?? WAKE_LABELS[wake.trigger] ?? "Wake-up waiting for agent",
    actionLabel: "Wake agent",
    target: { surface: "wake" },
    urgent: failed ? "danger" : "amber",
    since: wake.since,
  }
}
