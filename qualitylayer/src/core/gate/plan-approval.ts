// Whose approval a Plan needs. Settings may skip the person's for their own work, never for a plan
// that someone else wrote or changed.

import type { Ctx } from "../../ctx.ts"
import { readConfig } from "../config.ts"
import type { GateMode } from "../flow.ts"
import { sharedPage, taskPage } from "../share/records.ts"
import { readTaskDesign } from "../share/task-design.ts"
import { stopPageName } from "../stop/names.ts"
import { planStop } from "../stop/stops.ts"
import { type AdoptionRecord, isForeign, readAdoption } from "../task/adoption.ts"
import type { Task } from "../task/store.ts"

/** Someone else sent the task's Plan page back, and it is in place here. */
async function cameBack(ctx: Ctx, task: Task): Promise<boolean> {
  const stop = await planStop(ctx, task)
  if (stop === null) return false
  const page = await sharedPage(ctx, task.repoId, taskPage(task.slug, stopPageName(stop.id)))
  return page?.received !== undefined
}

/** A record that does not say where its plan came from could be anyone's. */
const isOfUnknownOrigin = (record: AdoptionRecord | null): boolean =>
  record !== null && typeof record.source?.kind !== "string"

/** Someone else wrote this task's plan, changed it or gave the page it builds from, or may have: no setting skips the person's approval. */
export async function isTheirPlan(ctx: Ctx, task: Task): Promise<boolean> {
  if ((await readTaskDesign(ctx, task)) !== null) return true
  const record = await readAdoption(ctx, task)
  return isForeign(record) || isOfUnknownOrigin(record) || (await cameBack(ctx, task))
}

/** The approvals this task takes: its own setting, else Settings'; someone else's words always ask. */
export async function approvalsOf(ctx: Ctx, task: Task): Promise<GateMode> {
  if (await isTheirPlan(ctx, task)) return "two-gates"
  return task.gateMode ?? (await readConfig(ctx)).gateMode
}
