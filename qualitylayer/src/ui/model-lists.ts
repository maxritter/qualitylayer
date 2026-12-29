import { livenessOf } from "../core/live/liveness.ts"
import { agentAtWork, beforeCall } from "../core/stop/drawing.ts"
import type { TaskDetail, TaskSummary } from "./api.ts"
import { autonomous, isClosed, isEarlier } from "./model-core.ts"
import { finalApproved, openWaits, staysOpen } from "./shell/lines.ts"

export type Groups = {
  you: TaskSummary[]
  progress: TaskSummary[]
  shipped: TaskSummary[]
  archived: TaskSummary[]
}

export type Need = "" | "you" | "running" | "shipped"
export type TaskFilter = { need: Need; agent: string; project: string; factory?: string }

export const NEED_WORD: Record<Exclude<Need, "">, string> = {
  you: "Needs you",
  running: "Running",
  shipped: "Shipped",
}

export function matchesFactoryFilter(task: TaskSummary, factory = ""): boolean {
  if (factory === "") return true
  const taskFactoryId = task.factory?.id ?? "ql/standard"
  return taskFactoryId === factory
}

export function filterTasks(
  tasks: TaskSummary[],
  project: string,
  agent: string,
  factory = "",
): TaskSummary[] {
  return tasks.filter(
    (t) =>
      (project === "" || t.project === project) &&
      (agent === "" || t.session?.agent === agent) &&
      matchesFactoryFilter(t, factory),
  )
}

export function askingYou(task: TaskSummary, now = Date.now()): boolean {
  const gateOpen = task.gate !== null && !task.gate.settled
  const question = (task as Partial<TaskDetail>).question
  const pending =
    question !== undefined
      ? question !== null
      : task.batch != null
        ? task.batch.members.some((member) => member.answer === undefined)
        : task.live?.question != null
  const permission =
    task.live?.signals != null && livenessOf(task.live.signals, now).state === "permission"
  return !isClosed(task) && !gateOpen && (pending || permission)
}

export function waitsOnItems(task: TaskSummary): boolean {
  return (task.openItems ?? 0) > 0 && !isClosed(task) && task.stage === "plan"
}

export function agentMissing(task: TaskSummary, now = Date.now()): boolean {
  if (task.session !== null || isClosed(task) || task.action !== null) return false
  // The agent of a factory's own stage has no session with the task; its hooks say that it works.
  if (agentAtWork(task.live?.signals, null, now)) return false
  return task.stage === "implement" || task.stage === "verify"
}

/** A saved review waits for the person, unless its agent works on it again (a fix they asked for). */
export function reviewReady(task: TaskSummary, now = Date.now()): boolean {
  if (task.reviewReady !== true || isClosed(task)) return false
  return task.live?.signals == null || livenessOf(task.live.signals, now).state !== "working"
}

export function needsYou(current: TaskSummary, now = Date.now()): boolean {
  const task = beforeCall(current, now)
  if (isEarlier(task)) return false
  if (finalApproved(task) && !isClosed(task)) return askingYou(task, now)
  if (autonomous(task)) return task.action === "implement" || agentMissing(task, now)
  if (
    task.action !== null ||
    task.stage === "verify" ||
    askingYou(task, now) ||
    reviewReady(task, now)
  )
    return true
  return waitsOnItems(task) || agentMissing(task, now) || openWaits(task)
}

export function groupTasks(
  tasks: TaskSummary[],
  project: string,
  agent = "",
  now = Date.now(),
): Groups {
  const all = filterTasks(tasks, project, agent)
  const scoped = all.filter((t) => !t.archived)
  return {
    you: scoped.filter((t) => needsYou(t, now)),
    progress: scoped.filter((t) => !needsYou(t, now) && !isClosed(t) && !finalApproved(t)),
    shipped: scoped.filter((t) =>
      isClosed(t) ? !staysOpen(t) : finalApproved(t) && !needsYou(t, now),
    ),
    archived: all.filter((t) => t.archived),
  }
}
