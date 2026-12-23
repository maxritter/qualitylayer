import type { Ctx } from "../../ctx.ts"
import { readConfig } from "../config.ts"
import { readGate } from "../gate/gate-types.ts"
import { patchReadme, type Task } from "../task/store.ts"
import type { BoardCard } from "./types.ts"

export function linkedStory(c: BoardCard) {
  return c.context.find((x) => x.kind === "story")?.ref
}
export function attachTask(c: BoardCard, task: Task) {
  c.task = `${task.repoId}~${task.slug}`
  c.stage = task.stage
  c.state = task.stage === "shipped" ? "shipped" : "active"
  c.status = task.stage === "plan" ? "Planning" : task.stage
}
/**
 * A linked task still in Plan from before tasks kept their cadence takes the board's, both
 * approvals, unless its Plan already waits on a gate under another cadence; a task's own cadence
 * is never changed.
 */
export async function pinBoardGates(ctx: Ctx, task: Task): Promise<Task> {
  if (task.stage !== "plan" || task.gateMode !== undefined) return task
  const pending = (await readGate(ctx, task))?.decision === "pending"
  if (pending && (await readConfig(ctx)).gateMode !== "two-gates") return task
  await patchReadme(ctx, task, { gate_mode: "two-gates" })
  return { ...task, gateMode: "two-gates" }
}
