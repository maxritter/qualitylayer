// A task whose agent runs outside the App ("In my own agent") asks its questions and takes
// its approval in that agent's own chat or picker, and nowhere else (core/task/asked-there.ts). The App shows such a task read-only
// and offers one way in: Continue in QualityLayer, which opens the Agent sidebar where the task's
// agent can be started in the App. Starting an App run moves the task's answers to "app".

import { approvesInAgent, asksInAgent, inAgent } from "../core/task/sides.ts"

/** A task payload's two sides; an older payload may lack them, which means the App's. */
type Payload = {
  answers?: "app" | "terminal" | undefined
  approvals?: "app" | "terminal" | undefined
}
const sides = (task: Payload) => ({ answers: task.answers ?? "app", approvals: task.approvals })

/** The task's questions and feedback are answered in its agent's own chat. */
export const runsOutside = (task: Payload): boolean => asksInAgent(sides(task))

/**
 * The task's approvals (the Plan, its Your calls, the build choice and the final approval) happen in
 * its agent's own chat. Unset in an older payload, they follow the questions' side.
 */
export const approvesOutside = (task: Payload): boolean => approvesInAgent(sides(task))

/** Both sides are the App's: the task's planner and builder run in the App, not in an agent's chat. */
export const runsInApp = (task: Payload): boolean => !inAgent(sides(task))

const continueListeners = new Set<() => void>()

/**
 * Called whenever the person chooses Continue in QualityLayer, after the sidebar has opened on the
 * Agent panel. `App` subscribes once to put the Agent sidebar's mode back to "In the App":
 *
 *   useEffect(() => onContinueInQualityLayer(() => changeWorkspaceMode("agent")), [changeWorkspaceMode])
 *
 * Returns the unsubscribe function.
 */
export function onContinueInQualityLayer(listener: () => void): () => void {
  continueListeners.add(listener)
  return () => {
    continueListeners.delete(listener)
  }
}

/** What the Implement page says instead of the start card; the task's row says the same. */
export { buildsNextLine } from "../core/task/builds-next.ts"
