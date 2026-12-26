// The reply to `qualitylayer gate decide` when the person decided this gate already.

import * as gate from "../../core/gate/gate.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"

/** The stages a task can stand at once its gate was decided; at another one the decision is an old one. */
function stagesAfter({ target, decision }: gate.GateFile): readonly string[] {
  if (target !== gate.FINAL) return ["plan", "implement"]
  // A request for changes may have sent the task back from Verify already.
  return decision === "changes" ? ["verify", "shipped", "implement"] : ["verify", "shipped"]
}

export async function alreadyDecidedReply(
  ctx: Ctx,
  task: Task,
  currentGate: Awaited<ReturnType<typeof gate.readGate>>,
): Promise<Result<unknown> | null> {
  if (currentGate === null || currentGate.decision === "pending") return null
  const stageMatchesTarget = stagesAfter(currentGate).includes(task.stage)
  if (currentGate.settled === true && !stageMatchesTarget) return null
  if (currentGate.settled !== true) {
    await gate.settle(ctx, task, currentGate)
  }
  const subject = currentGate.target === "final" ? "The change" : "The Plan"
  const verb = currentGate.decision === "approved" ? "approved" : "answered"
  const where = currentGate.by === "cockpit" ? " in the App" : ""
  return ok(
    gate.withFollowUpCommand(
      {
        decided: currentGate.decision,
        message: `${subject} is already ${verb}${where}. Run \`qualitylayer next\` to continue.`,
        already: true,
      },
      "qualitylayer next",
    ),
  )
}
