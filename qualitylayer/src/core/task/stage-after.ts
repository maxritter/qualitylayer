import { engineMissing, nextStage } from "#engine"
import { err, ok, type Result } from "../../ctx.ts"
import type { Stage, TaskEvent } from "./stages.ts"

/** The two moves only the person's approval makes, whatever the engine answers. */
const needsApproval = (from: Stage, to: Stage): boolean =>
  to === "shipped" || (from === "plan" && to === "implement")

/** The stage an event moves a task to, as the workflow engine says, or why it moves nowhere. */
export function stageAfter(task: { stage: Stage }, event: TaskEvent): Result<Stage> {
  const missing = engineMissing()
  if (missing !== null) return err({ code: "workflow_unavailable", message: missing })
  const to = nextStage(task, event)
  if (to !== null && (event === "gate_approved" || !needsApproval(task.stage, to))) return ok(to)
  return err({
    code: "illegal_transition",
    message: `event "${event}" is not legal at stage "${task.stage}"`,
    from: task.stage,
    event,
  })
}
