// Verify's mode for a task, read from its record: what the App, `next` and `status` show while a task is
// in Verify. Reading only.

import type { Ctx } from "../../ctx.ts"
import { passStanding } from "../verification.ts"
import { type VerifyMode, verifyModeOf } from "./stages.ts"
import { readEvents, type Task } from "./store.ts"

/** The mode of a task in Verify, or null for a task in any other stage. */
export async function readVerifyMode(ctx: Ctx, task: Task): Promise<VerifyMode | null> {
  if (task.stage !== "verify") return null
  const events = await readEvents(ctx, task)
  const mode = verifyModeOf(events)
  // A change by the task's own sessions withdraws its passed review (Max), whoever proved it.
  return mode === "yours" && !(await stillProven(ctx, task)) ? "rechecking" : mode
}

/** Whether the change is still what `done` found nothing missing in, code and Plan. */
const stillProven = async (ctx: Ctx, task: Task): Promise<boolean> =>
  (await passStanding(ctx, task)).stands
