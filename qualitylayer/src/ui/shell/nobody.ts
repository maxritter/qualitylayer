import { unattended } from "../../core/interaction-shell/status.ts"
import type { StatusInput } from "../../core/interaction-shell/status-helpers.ts"
import { liveTaskRun } from "../chat/use-chat-archive.ts"
import type { RunWindow } from "../run-context.tsx"

/** The App session that starts on the task, until its agent gives its first sign. */
export const startingRun = (
  task: StatusInput & { id: string },
  runs: readonly RunWindow[],
): RunWindow | undefined => (unattended(task) ? liveTaskRun(runs, task.id) : undefined)

/**
 * No agent works on the task and no App session is starting on it: the header's chip, its panel and a
 * factory's stage page say so by the rule Home and the sidebar use.
 */
export const nobodyWorks = (
  task: StatusInput & { id: string },
  runs: readonly RunWindow[],
): boolean => unattended(task) && startingRun(task, runs) === undefined
