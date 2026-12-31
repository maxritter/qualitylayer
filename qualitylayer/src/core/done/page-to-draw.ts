// The result's page, asked for when it is due. The task's text says it once, at the start; by Verify a
// long session was compacted and no longer has it, and the person then gets the bare records.

import { phaseText } from "#workflow"
import type { Ctx } from "../../ctx.ts"
import { stopPageName } from "../stop/names.ts"
import { lookAtStopPage } from "../stop/page.ts"
import { finalStop } from "../stop/stops.ts"
import type { Task } from "../task/store.ts"
import { reasonOf } from "./risk.ts"

const PARTS = ["Draw them in the look", "- **The result's page**", "The App shows the whole page"]

/** How the result's page is drawn, in the task's own words; empty once it is there, or for a small change. */
export async function pageToDraw(ctx: Ctx, task: Task): Promise<string> {
  const stop = await finalStop(ctx, task)
  if (stop === null || stop.noPage || task.factory?.background) return ""
  const { page, broken } = await lookAtStopPage(ctx, task, stop.id)
  if (page !== null || broken !== undefined || (await reasonOf(ctx, task)) === null) return ""
  const how = (phaseText("task") ?? "")
    .split("\n")
    .filter((line) => PARTS.some((part) => line.startsWith(part)))
    .join("\n\n")
    .replace("Draw them", "Draw it")
    .replaceAll("{result_page_name}", stopPageName(stop.id))
  return `No page shows the person the result yet: without one they read the bare records. Draw it now.\n\n${how}`
}
