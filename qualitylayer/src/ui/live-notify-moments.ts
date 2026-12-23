import { NAMES } from "../core/docs/names.ts"
import { shellStatus } from "../core/interaction-shell/status.ts"
import { PLAN_UNWRITTEN, planUnwritten } from "../core/interaction-shell/status-helpers.ts"
import { agentName } from "../core/live/liveness.ts"
import { beforeCall } from "../core/stop/drawing.ts"
import { askedInAgent } from "../core/task/sides.ts"
import type { TaskSummary } from "./api.ts"
import type { LiveNotice } from "./live-notify.ts"
import {
  appRunningNoticeOf,
  appWaitHoldWakeAt,
  type NoticeMaker,
  tellsFrontQuestion,
  waitConfirmed,
} from "./live-notify-app.ts"
import { chatMoment, noticeWakeAt as chatNoticeWakeAt, isChatTask } from "./live-notify-chat.ts"
import { questionOf, statusOf } from "./live-status.ts"
import { pendingGate, viewedStep } from "./model.ts"
import { approvesOutside, runsInApp, runsOutside } from "./outside.ts"
import { turnFor } from "./turn/projection.ts"

export { chatMoment, isChatTask }

/** Soonest time any held wait (chat or workflow) clears its 2 s confirmation debounce hold. */
export function noticeWakeAt(tasks: readonly TaskSummary[], now: number): number | null {
  let soonest = chatNoticeWakeAt(tasks, now)
  for (const task of tasks) {
    if (task.archived || task.stage === "shipped" || task.stage === "abandoned") continue
    if (isChatTask(task)) continue
    const at = appWaitHoldWakeAt(task, now)
    if (at !== null && at > now && (soonest === null || at < soonest)) soonest = at
  }
  return soonest
}

function isTaskMutedForNotices(task: TaskSummary): boolean {
  if (runsOutside(task) && approvesOutside(task)) return true
  return task.archived || task.stage === "shipped" || task.stage === "abandoned"
}

function batchNotice(opts: {
  task: TaskSummary
  now: number
  question: ReturnType<typeof questionOf>
  questionsHere: boolean
  batchKey?: string | null
  batchText?: string
  make: NoticeMaker
}): LiveNotice | null {
  const { task, now, question, questionsHere, batchKey, batchText, make } = opts
  const batch = turnFor(task.id)?.batch
  const activeBatch =
    batchKey === undefined ? (batch?.questions.length ? batch.id : null) : batchKey
  if (activeBatch === null || !questionsHere || !waitConfirmed(task.waitingSince, now)) return null
  const body = batchText?.startsWith(`${task.title} · `)
    ? batchText.slice(task.title.length + 3)
    : (batchText ?? question?.text ?? "Answer the agent's questions in the App.")
  return make(
    `batch|${activeBatch}`,
    "Your turn",
    body,
    `#/task/${encodeURIComponent(task.id)}/${encodeURIComponent(NAMES.plan)}?focus=plan`,
  )
}

function gateNotice(opts: {
  task: TaskSummary
  now: number
  question: ReturnType<typeof questionOf>
  make: NoticeMaker
}): LiveNotice | null {
  const { task, now, question, make } = opts
  const gate = pendingGate(task)
  if (gate === null || task.gate?.locked || question !== null || approvesOutside(task)) return null
  if (!waitConfirmed(task.gate?.opened, now)) return null
  const isPlan = viewedStep(gate) === "plan"
  const gateRoute = isPlan
    ? `#/task/${encodeURIComponent(task.id)}/${encodeURIComponent(NAMES.plan)}?focus=plan`
    : `#/task/${encodeURIComponent(task.id)}/verify?focus=verify`
  if (planUnwritten(task))
    return make(
      `${task.gate?.id ?? gate}|${task.gate?.opened}`,
      `${task.title}: ${PLAN_UNWRITTEN}`,
      "The agent asked for your approval first. Ask it for the Plan, or approve without one.",
      gateRoute,
    )
  return make(
    `${task.gate?.id ?? gate}|${task.gate?.opened}`,
    isPlan ? `${task.title}: Plan ready` : `${task.title} needs your review`,
    isPlan ? "Read the Plan and approve it." : "The change waits for your review.",
    gateRoute,
  )
}

function batchOrGateNotice(opts: {
  task: TaskSummary
  now: number
  question: ReturnType<typeof questionOf>
  questionsHere: boolean
  batchKey?: string | null
  batchText?: string
  make: NoticeMaker
}): LiveNotice | null {
  return batchNotice(opts) ?? gateNotice(opts)
}

/** The moment of a task that deserves a notice, keyed so that it is told once; null when none. */
export function liveNoticeOf(
  current: TaskSummary,
  now: number,
  batchKey?: string | null,
  batchText?: string,
): LiveNotice | null {
  const task = beforeCall(current, now)
  if (isTaskMutedForNotices(task)) return null
  if (isChatTask(task)) return chatMoment(task, now).notice
  const status = statusOf(task, now)
  const name = agentName(task.live?.signals?.agent ?? task.session?.agent ?? null)
  const route = `#/task/${encodeURIComponent(task.id)}`
  const canonical = shellStatus(task, now)
  const question = questionOf(task)
  const projected = turnFor(task.id)?.questions
  const questionsHere = !askedInAgent(task, question ? [question] : (projected ?? []))
  const make: NoticeMaker = (key, title, body, routeOverride) => ({
    key: `${task.id}|${key}`,
    title,
    body: `${body}\n${task.title}`,
    route: routeOverride ?? route,
  })
  const leading = batchOrGateNotice({
    task,
    now,
    question,
    questionsHere,
    batchKey,
    batchText,
    make,
  })
  if (leading !== null) return leading
  if (!runsInApp(task)) {
    const asked =
      status.state === "needs-you" && question !== null && (!question.front || tellsFrontQuestion())
    return questionsHere &&
      asked &&
      status.target?.kind === "question" &&
      waitConfirmed(task.waitingSince, now)
      ? make(
          `question|${question.number}`,
          `Question ${question.number} for you`,
          question.text,
          `#/task/${encodeURIComponent(task.id)}/${encodeURIComponent(NAMES.plan)}?focus=plan`,
        )
      : null
  }
  return appRunningNoticeOf({ task, name, status, canonical, question, now, make })
}
