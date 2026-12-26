// A request for changes at a gate takes the task's run back to the stage that fixes it.
import type { Ctx } from "../../ctx.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import type { GateFile } from "../gate/gate-types.ts"
import { gateKeyOf, gateTakingChanges } from "./factory-transition.ts"
import { advance } from "./machine.ts"
import type { Task } from "./store.ts"

/** How often a request reads the run again when a result was saved on it meanwhile. */
const REQUEST_TRIES = 5

/**
 * The person asked for changes at the Plan's or the final gate: the run takes the way back its pinned
 * factory names. Standard's final review stays in Verify; Bugfix's goes back to its fix, and the stages
 * between run again. Without a run at that gate, or without such a way, the task stays where it is.
 * Repeating it moves nothing.
 */
export async function returnForChanges(
  ctx: Ctx,
  task: Task,
  { id, opened, target, by, requestChanges }: GateFile,
): Promise<void> {
  if (task.layout !== "factory-v1") return
  const surface = target === "final" ? "verify" : "plan"
  const remark = requestChanges?.text
  for (let tries = 1; ; tries++) {
    const at = gateTakingChanges(task, await readTaskFactoryRun(ctx, task.runtimeDir), surface)
    if (at === null) return
    const moved = await advance(ctx, task, {
      expectedRevision: at.run.revision,
      inputId: `changes:${id ?? opened}`,
      event: {
        type: "gate.decided",
        decision: "changes-requested",
        decidedBy: by === "cockpit" ? "app" : "cli",
        ...(remark ? { remark } : {}),
        gateKey: gateKeyOf(at.run, at.attempt, at.gate),
      },
    })
    if (moved.ok) return
    if (moved.code !== "conflict" || tries >= REQUEST_TRIES) throw new Error(moved.message)
  }
}
