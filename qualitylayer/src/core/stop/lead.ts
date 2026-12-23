// What the task's drawn page says in its own words: first, as the lead of its commit message and its
// Jira summary, and whole, for the plain Verify file.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { pageLead, pageStory } from "./markdown.ts"
import { readStopPage } from "./page.ts"
import { finalStop, planStop } from "./stops.ts"

async function written(ctx: Ctx, task: Task, stop: string): Promise<string> {
  const page = await readStopPage(ctx, task, stop)
  return page === null ? "" : ctx.fs.readFile(page.path).catch(() => "")
}

/** The opening paragraph of one stop's page; empty without a page or without words on it. */
export const stopLead = async (ctx: Ctx, task: Task, stop: string): Promise<string> =>
  pageLead(await written(ctx, task, stop))

/** All one stop's page says, to stand under a heading of that level; empty like its lead. */
export const stopStory = async (
  ctx: Ctx,
  task: Task,
  stop: string,
  under: number,
): Promise<string> => pageStory(await written(ctx, task, stop), { under })

/** The opening paragraph of the result page, else of the Plan's page; empty while neither has words. */
export async function drawnLead(ctx: Ctx, task: Task): Promise<string> {
  for (const stop of [await finalStop(ctx, task), await planStop(ctx, task)]) {
    const lead = stop === null ? "" : await stopLead(ctx, task, stop.id)
    if (lead !== "") return lead
  }
  return ""
}
