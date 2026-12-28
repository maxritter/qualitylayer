// What Needs you is read from: a task with its open questions, its approvals and since when it waits.

import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import type { TaskAttention } from "../../interaction/contracts.ts"
import type { GateMode } from "../flow.ts"
import type { StartupPrompt } from "../run/startup-prompt.ts"
import type { StatusInput } from "./status-helpers.ts"

export type AttentionTaskInput = StatusInput & {
  startupPrompt?: StartupPrompt
  gateMode?: GateMode
  verifyMode?: string | null
  waitingSince?: number | null
  created?: number
  pullRequest?: { state?: string; attention?: boolean } | null
  factoryRun?: ResolvedFactoryRun | null
  factoryReadinessIssue?: {
    projectId: string
    checkoutId: string
    factoryId: string
    workerId?: string
    summary: string
  } | null
}

export function sinceOf(task: AttentionTaskInput, fallback: number): number {
  return task.waitingSince ?? task.created ?? fallback
}

export const waitingQuestion = (task: AttentionTaskInput) =>
  (task.question === undefined ? task.live?.question : task.question) ?? null

export const openBatchCount = (task: AttentionTaskInput): number =>
  task.batch?.members.filter((m) => m.answer === undefined).length ?? 0

/**
 * The questions the person owes before the approval they stand at; the approval's own question is not
 * one of them. The server counts them. A task without its count is read from what it shows: the list's
 * report leaves a Plan approval's own question out, so there it is a real one.
 */
export function questionsBeforeApproval(task: AttentionTaskInput): number {
  if (task.questionsOpen !== undefined) return task.questionsOpen
  const question = waitingQuestion(task)
  const listed = task.question === undefined && task.stage === "plan"
  const approval =
    !listed && question?.gate != null && !("item" in question && question.item !== undefined)
  return Math.max(question !== null && !approval ? 1 : 0, openBatchCount(task))
}

export const questionsHoldPlan = (task: AttentionTaskInput): boolean =>
  task.stage === "plan" && questionsBeforeApproval(task) > 0

export const planApproval = (task: AttentionTaskInput, now: number): TaskAttention => ({
  kind: "plan-approval",
  summary: "Plan ready to approve",
  actionLabel: "Review the Plan",
  target: { surface: "step", step: "plan" },
  urgent: "amber",
  since: sinceOf(task, now),
})
