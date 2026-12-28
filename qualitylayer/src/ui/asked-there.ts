import { agentGone, approvedThere, askedThere } from "../core/task/asked-there.ts"
import type { TaskDetail } from "./api.ts"
import { useNow } from "./hooks.ts"

const EVERY_MS = 5000

type Asked = Parameters<typeof askedThere>[1]

/** Whether the task's agent asks these in its own window now: the App then shows them, to read. */
export function useAskedThere(task: TaskDetail, questions: Asked): boolean {
  const signals = task.live?.signals
  const now = useNow(signals != null && !agentGone(signals, Date.now()), EVERY_MS)
  return askedThere(task, questions, signals, now)
}

/** Whether the task's approvals are decided in its agent's own window now. */
export function useApprovedThere(task: TaskDetail): boolean {
  const signals = task.live?.signals
  const now = useNow(signals != null && !agentGone(signals, Date.now()), EVERY_MS)
  return approvedThere(task, signals, now)
}
