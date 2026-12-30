// Whose approval a Plan needs. Settings may skip the person's for their own work, never for a plan
// that someone else wrote or changed.

import type { Ctx } from "../../ctx.ts"
import { readConfig } from "../config.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { GATE_MODES, type GateMode, gateModeOf } from "../flow.ts"
import { sharedPage, taskPage } from "../share/records.ts"
import { readTaskDesign } from "../share/task-design.ts"
import { stopPageName } from "../stop/names.ts"
import { planStop } from "../stop/stops.ts"
import { type AdoptionRecord, isForeign, readAdoption } from "../task/adoption.ts"
import { readEvents, type Task } from "../task/store.ts"
import { pinnedGateMode } from "../task/store-create-factory.ts"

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

/** The approvals the task started with or was set to by command; null for a task that keeps no record. */
async function recordedApprovals(ctx: Ctx, task: Task): Promise<GateMode | null> {
  const set = (await readEvents(ctx, task)).findLast(
    ({ event, gate_mode }) => event === "task_classified" && gate_mode !== undefined,
  )
  if (set !== undefined) return gateModeOf(set.gate_mode)
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  return run === null ? null : pinnedGateMode(run)
}

/**
 * The approvals this task takes: its own setting, else Settings'; someone else's words always ask. The
 * setting stands in the Plan's file, which the agent writes, so what it says there skips no approval
 * that the record asks for.
 */
export async function approvalsOf(ctx: Ctx, task: Task): Promise<GateMode> {
  if (await isTheirPlan(ctx, task)) return "two-gates"
  const said = task.gateMode ?? (await readConfig(ctx)).gateMode
  const recorded = (await recordedApprovals(ctx, task)) ?? said
  return GATE_MODES.indexOf(said) < GATE_MODES.indexOf(recorded) ? said : recorded
}
