// Whose approval a Plan needs. Settings may skip the person's for their own work, never for a plan
// that someone else wrote.

import type { Ctx } from "../../ctx.ts"
import { readConfig } from "../config.ts"
import type { GateMode } from "../flow.ts"
import { isForeign, readAdoption } from "../task/adoption.ts"
import type { Task } from "../task/store.ts"

/** The approvals this task takes: its own setting, else Settings'; someone else's plan always asks. */
export async function approvalsOf(ctx: Ctx, task: Task): Promise<GateMode> {
  if (isForeign(await readAdoption(ctx, task))) return "two-gates"
  return task.gateMode ?? (await readConfig(ctx)).gateMode
}
