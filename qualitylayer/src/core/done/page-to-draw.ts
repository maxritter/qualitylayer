// The result's page, asked for when it is due. The task's text says it once, at the start; by Verify a
// long session was compacted and no longer has it, and the person then gets the bare records.

import { phaseText } from "#workflow"
import type { Ctx } from "../../ctx.ts"
import { holdsNothing } from "../git/second-code.ts"
import { stopPageName } from "../stop/names.ts"
import { lookAtStopPage } from "../stop/page.ts"
import { finalStop, type Stop } from "../stop/stops.ts"
import type { Task } from "../task/store.ts"
import { reasonOf } from "./risk.ts"

const PARTS = ["Draw them in the look", "- **The result's page**", "The App shows the whole page"]

/** The stop whose page nobody drew yet; null where there is one or none is wanted. */
async function withoutPage(ctx: Ctx, task: Task): Promise<Stop | null> {
  const stop = await finalStop(ctx, task)
  if (stop === null || stop.noPage || task.factory?.background) return null
  const { page, broken } = await lookAtStopPage(ctx, task, stop.id)
  return page !== null || broken !== undefined ? null : stop
}

/** A task that changed nothing has no code and no proof to show: without a page the person approves nothing. */
export async function pageOfNothing(ctx: Ctx, task: Task): Promise<string> {
  const stop = (await holdsNothing(ctx, task)) ? await withoutPage(ctx, task) : null
  if (stop === null) return ""
  return `Nothing was changed, so the page of the result is all the person gets, and there is none. Draw it: \`qualitylayer artifact new ${stopPageName(stop.id)}\`, with what was found in one sentence and a table of what was looked at.`
}

/** How the result's page is drawn, in the task's own words; empty once it is there, or for a small change. */
export async function pageToDraw(ctx: Ctx, task: Task): Promise<string> {
  const stop = (await reasonOf(ctx, task)) === null ? null : await withoutPage(ctx, task)
  if (stop === null) return ""
  const how = (phaseText("task") ?? "")
    .split("\n")
    .filter((line) => PARTS.some((part) => line.startsWith(part)))
    .join("\n\n")
    .replace("Draw them", "Draw it")
    .replaceAll("{result_page_name}", stopPageName(stop.id))
  return `No page shows the person the result yet: without one they read the bare records. Draw it now.\n\n${how}`
}
