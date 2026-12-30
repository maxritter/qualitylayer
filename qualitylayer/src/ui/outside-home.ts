// Home's wording for a task whose agent runs in the terminal. Kept apart from `outside.ts`, which the
// pages import, so the pages do not pull the task model in with it.

import { approvedThere, askedThere } from "../core/task/asked-there.ts"
import type { TaskSummary } from "./api.ts"
import { agentInfo, askingYou, pendingGate } from "./model.ts"

/** What the task waits for is asked in its agent's own window now; a closed session asks nothing. */
export function waitsThere(task: TaskSummary, now = Date.now()): boolean {
  const { signals, question } = task.live ?? {}
  return pendingGate(task) === null
    ? askedThere(task, question ? [question] : [], signals, now)
    : approvedThere(task, signals, now)
}

/**
 * What the person does in the terminal for a task that waits on them there, in Home's words
 * ("Answer 3 questions"); null when the task runs in the App or waits on nothing asked there.
 */
export function outsideAction(task: TaskSummary, now = Date.now()): string | null {
  if (!waitsThere(task, now)) return null
  const gate = pendingGate(task)
  if (gate === "final") return "Review the change"
  if (gate !== null) return (task.openItems ?? 0) === 1 ? "Make the last call" : "Review the Plan"
  if (!askingYou(task, now)) return null
  const open = task.batch?.members.filter((member) => member.answer === undefined).length || 1
  return `Answer ${open} ${open === 1 ? "question" : "questions"}`
}

/** Home's second line under such an action. */
export const outsideSub = (task: TaskSummary): string =>
  `${agentInfo(task.session?.agent).name} asks there · the App follows along`
