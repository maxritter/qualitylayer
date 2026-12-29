// What `gate decide` and `question poll` say where the person decided the gate already.

import * as gate from "../../core/gate/gate.ts"
import { afterApproval } from "../../core/next/after-approval.ts"
import { planApprovedReply } from "../../core/next-ship.ts"
import type { Task } from "../../core/task/store.ts"
import type { Ctx } from "../../ctx.ts"

/** The stages a task can stand at once its gate was decided; at another one the decision is an old one. */
function stagesAfter({ target, decision }: gate.GateFile): readonly string[] {
  if (target !== gate.FINAL) return ["plan", "implement"]
  // A request for changes may have sent the task back from Verify already.
  return decision === "changes" ? ["verify", "shipped", "implement"] : ["verify", "shipped"]
}

export async function alreadyDecided(
  ctx: Ctx,
  task: Task,
  currentGate: Awaited<ReturnType<typeof gate.readGate>>,
): Promise<Record<string, unknown> | null> {
  if (currentGate === null || currentGate.decision === "pending") return null
  const stageMatchesTarget = stagesAfter(currentGate).includes(task.stage)
  if (currentGate.settled === true && !stageMatchesTarget) return null
  if (currentGate.settled !== true) {
    await gate.settle(ctx, task, currentGate)
  }
  const decided = { decided: currentGate.decision, already: true }
  if (currentGate.decision === "approved") {
    const final = currentGate.target === gate.FINAL
    const stop = await (final ? afterApproval : planApprovedReply)(ctx, task)
    if (stop !== null) return { ...decided, ...stop }
  }
  const subject = currentGate.target === gate.FINAL ? "The change" : "The Plan"
  const message = `${subject} is already answered. Run \`qualitylayer next\` to continue.`
  return { ...decided, message, then_do: "qualitylayer next" }
}
