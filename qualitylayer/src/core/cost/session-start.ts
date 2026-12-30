import type { Ctx } from "../../ctx.ts"
import { RUN_ID } from "../run/registry-io.ts"
import { readRun } from "../run/registry-state.ts"
import type { CostTask, SessionNote } from "./task-cost-notes.ts"

/** When the App started this very session for this task; null for one the person started, or a helper. */
export function startedFor(ctx: Ctx, note: SessionNote, task: CostTask): number | null {
  const id = ctx.env.get("QUALITYLAYER_RUN")
  const run = id && RUN_ID.test(id) ? readRun(ctx.home, id) : null
  if (run?.nativeSession !== note.id) return null
  const own = run.purpose.kind === "task" ? run.purpose.task : run.allocatedTask && run.task
  if (own !== `${task.repoId}~${task.slug}`) return null
  const at = Date.parse(run.startedAt)
  return Number.isFinite(at) ? at : null
}
