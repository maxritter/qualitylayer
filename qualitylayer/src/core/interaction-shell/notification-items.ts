import type { AgentStatus, Notification, QuestionBatch } from "../../interaction/contracts.ts"
import type { TaskSummary } from "../../server/api.ts"
import { type FlowStepId, flowStepOf } from "../flow.ts"
import { beforeCall } from "../stop/drawing.ts"
import { approvesInAgent, askedInAgent, asksInAgent, inAgent, sideOf } from "../task/sides.ts"
import { autonomousTask, openNeeds, shellStatus } from "./status.ts"
import { PLAN_UNWRITTEN, planUnwritten } from "./status-helpers.ts"

type BaseNotification = Pick<Notification, "project" | "state" | "settledAt" | "batch">

export function isNotifiableTask(task: TaskSummary): boolean {
  if (task.archived || task.handedBack !== undefined) return false
  if (task.stage === "shipped" || task.stage === "abandoned") return false
  // A task asked wholly in its agent tells nothing here; a split one tells its App side.
  return !(asksInAgent(task) && approvesInAgent(task))
}

function isApprovalReady(task: TaskSummary): boolean {
  if (task.openItems !== 0) return false
  if (task.action !== "review" && task.action !== "final") return false
  const hasOpenNeed = task.live?.needs.some((need) => need.state === "open") ?? false
  return !hasOpenNeed && task.live?.refusal == null
}

function batchQuestionRows(
  task: TaskSummary,
  step: FlowStepId,
  base: BaseNotification,
  batch: QuestionBatch | null | undefined,
): Notification[] {
  if (!batch) return []
  return batch.questions
    .filter((q) => sideOf(task, q) === "app")
    .map((q) => ({
      ...base,
      id: `${task.id}|${q.id}`,
      batch: `${task.id}|${batch.id}`,
      text: `${task.title} · ${q.question}`,
      at: batch.asked,
      target: { taskId: task.id, step, itemId: q.id, view: step },
    }))
}

function needItemRows(
  task: TaskSummary,
  base: BaseNotification,
  autonomous: boolean,
): Notification[] {
  if (autonomous) return []
  // A split task tells only what the App asks: the Plan's questions before its approval opens on
  // the questions' side, the rest (decisions at the approval, confirmations, the build) on the
  // approvals' side.
  const asksHere = !asksInAgent(task)
  const approvesHere = !approvesInAgent(task)
  const items =
    task.needs?.filter(
      (i) =>
        i.state !== "chosen" &&
        (i.step === "plan" && task.action !== "review" ? asksHere : approvesHere),
    ) ?? []
  return items.map((item) => {
    // An item of the build is answered where the person reviews it: on Verify.
    const itemStep = task.stage === "verify" && item.step === "implement" ? "verify" : item.step
    return {
      ...base,
      id: `${task.id}|${item.id}`,
      text: `${task.title} · ${item.what}`,
      at: task.waitingSince ?? task.created,
      target: { taskId: task.id, step: itemStep, itemId: item.id, view: itemStep },
    }
  })
}

function liveQuestionRow(
  task: TaskSummary,
  step: FlowStepId,
  base: BaseNotification,
  question: NonNullable<NonNullable<TaskSummary["live"]>["question"]>,
): Notification {
  return {
    ...base,
    id: `${task.id}|question:${question.number}`,
    batch: `${task.id}|question:${question.number}`,
    text: `${task.title} · ${question.text}`,
    at: task.live?.signals?.question ?? task.waitingSince ?? task.created,
    target: { taskId: task.id, step, itemId: `question:${question.number}`, view: step },
  }
}

function inAgentRows(task: TaskSummary, step: FlowStepId, base: BaseNotification): Notification[] {
  const question = task.live?.question
  if (question != null && !askedInAgent(task, [question])) {
    return [liveQuestionRow(task, step, base, question)]
  }
  if (approvesInAgent(task) || task.action === null) return []
  const actionLabel = task.action === "implement" ? "Start the build" : "Ready for your approval"
  return [
    {
      ...base,
      id: `${task.id}|${task.action}|${task.waitingSince ?? task.created}`,
      text: `${task.title} · ${actionLabel}`,
      at: task.waitingSince ?? task.created,
      target: { taskId: task.id, step, itemId: task.action, view: step },
    },
  ]
}

function verifyBuildNeedRows(
  task: TaskSummary,
  step: FlowStepId,
  base: BaseNotification,
  status: AgentStatus,
): Notification[] | null {
  if (task.stage !== "verify" || task.action !== null || status.state === "stopped") return null
  const open = task.live?.needs.filter((need) => need.state === "open") ?? []
  if (open.length === 0 || open.length !== openNeeds(task) || status.openItems !== open.length) {
    return null
  }
  return open.map((need) => ({
    ...base,
    id: `${task.id}|need:${need.for}`,
    text: `${task.title} · ${need.what}`,
    at: need.opened,
    target: { taskId: task.id, step, itemId: `need:${need.for}`, view: step },
  }))
}

function actionRowLabel(task: TaskSummary, status: AgentStatus, approvalReady: boolean): string {
  if (status.state === "stopped") return "Continue · your answers are kept"
  if (task.action === "implement") return "Start the build"
  if (approvalReady && planUnwritten(task)) return PLAN_UNWRITTEN
  if (approvalReady) return "Ready for your approval"
  const unit = status.openItems === 1 ? "thing" : "things"
  return `${status.openItems} ${unit}, then approve`
}

function shellStatusRows(
  task: TaskSummary,
  step: FlowStepId,
  base: BaseNotification,
  autonomous: boolean,
  now: number,
): Notification[] {
  const status = shellStatus(task, now)
  if (status.signals?.end?.kind === "permission" && status.state === "waits-for-you") {
    const at = status.signals.end.at
    return [
      {
        ...base,
        id: `${task.id}|permission|${at}`,
        text: `${task.title} · Agent needs permission · open its terminal`,
        at,
        target: { taskId: task.id, step, itemId: "permission", view: step },
      },
    ]
  }
  const liveQuestion = task.live?.question
  if (liveQuestion != null) return [liveQuestionRow(task, step, base, liveQuestion)]
  if (!autonomous) {
    const buildNeeds = verifyBuildNeedRows(task, step, base, status)
    if (buildNeeds !== null) return buildNeeds
  }
  if (task.action === null && status.state !== "stopped" && status.openItems <= 0) return []
  const itemId = status.state === "stopped" ? "continue" : (task.action ?? "your-turn")
  const at = task.waitingSince ?? status.lastActivity ?? task.created
  const label = actionRowLabel(task, status, isApprovalReady(task))
  return [
    {
      ...base,
      id: `${task.id}|${itemId}|${at}`,
      text: `${task.title} · ${label}`,
      at,
      target: { taskId: task.id, step, itemId, view: step },
    },
  ]
}

export function taskNotifications(
  current: TaskSummary,
  now: number,
  batch: QuestionBatch | null | undefined,
): Notification[] {
  const task = beforeCall(current, now)
  const step = flowStepOf(task.stage) ?? "plan"
  const autonomous = autonomousTask(task)
  const base: BaseNotification = {
    project: task.project,
    state: "open",
    settledAt: null,
    batch: null,
  }
  const questions = batchQuestionRows(task, step, base, batch)
  const items = needItemRows(task, base, autonomous)
  if (items.length > 0) return [...questions, ...items]
  if (questions.length > 0) return questions
  // The agent's own state, a question in its chat or the approval it asks: not the App's to tell.
  if (inAgent(task)) return inAgentRows(task, step, base)
  return shellStatusRows(task, step, base, autonomous, now)
}
