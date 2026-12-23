// Which version of a stop's page the person approved. The Plan's stands in the Plan's own front
// matter, beside the approval it belongs to: a checkout on another computer has that file and not
// the page, and must not read the missing page as a change.

import type { Ctx } from "../../ctx.ts"
import { parseDoc } from "../docs/frontmatter.ts"
import { FINAL, readGate } from "../gate/gate-types.ts"
import { type Task, taskDocPath } from "../task/store.ts"
import { PAGE_FIELD, readPageStamp } from "./page-stamp.ts"
import { readStopRecord } from "./record.ts"
import type { Stop } from "./stops.ts"

/** The Plan's approval and the page in it: null for one approved without a page, undefined before any. */
export async function approvedPlanPage(ctx: Ctx, task: Task): Promise<string | null | undefined> {
  const path = taskDocPath(task, "plan")
  if (!(await ctx.fs.exists(path))) return undefined
  const fields = parseDoc(await ctx.fs.readFile(path)).frontmatter
  return fields?.approved === true ? (readPageStamp(fields[PAGE_FIELD])?.digest ?? null) : undefined
}

/** The page in the last approval: null for one given without a page, undefined while none stands. */
async function approvedResultPage(ctx: Ctx, task: Task): Promise<string | null | undefined> {
  const gate = await readGate(ctx, task)
  // Reopened: the task was built on since, so that approval is of an earlier result.
  if (gate?.target !== FINAL || gate.decision !== "approved" || gate.reopened) return undefined
  return gate.page === undefined ? undefined : (gate.page?.digest ?? null)
}

/** The page in the approval of the Plan or of the result that stands now, as its own record says it. */
export async function pageInApproval(
  ctx: Ctx,
  task: Task,
  stop: Stop,
): Promise<string | null | undefined> {
  if (stop.surface === "plan") return approvedPlanPage(ctx, task)
  return stop.surface === "verify" ? approvedResultPage(ctx, task) : undefined
}

/** The digest the person approved here; null when they approved no page. */
export async function approvedDigest(ctx: Ctx, task: Task, stop: Stop): Promise<string | null> {
  const approved = await pageInApproval(ctx, task, stop)
  if (approved !== undefined || stop.surface === "plan") return approved ?? null
  return (await readStopRecord(ctx, task, stop.id))?.approved?.digest ?? null
}
