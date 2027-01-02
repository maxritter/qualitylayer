// A task's three step documents as the App's step pages read them, as `TaskDetail.pages` carries
// them: each file's body cut at its markers, with no records behind it.

import { join } from "node:path"
import { agentFileOf, folderDoc } from "../core/docs/names.ts"
import { slicesOf } from "../core/docs/slices.ts"
import { parseSliceLog, sliceLogPath, withTook } from "../core/done/slice-log.ts"
import type { StepPage } from "../core/pages/detail.ts"
import { type Task, taskDocPath } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { docCache } from "./doc-cache.ts"
import { STEP_PAGES, stepPage } from "./step-page.ts"

/** Until version 17: a build of 16.0 kept the tasks of its slices in the agents' file. */
async function withOldSlices(ctx: Ctx, task: Task, page: StepPage): Promise<StepPage> {
  if (page.slices?.length !== 0 || !page.markers.some(({ name }) => name === "slices")) return page
  const path = join(task.dir, agentFileOf("implement"))
  return { ...page, slices: (await docCache.read(ctx, path, "slices", slicesOf)) ?? [] }
}

async function withWork(ctx: Ctx, task: Task, page: StepPage): Promise<StepPage> {
  if (!page.slices?.length) return page
  const log = await docCache.read(ctx, sliceLogPath(task), "slice-log", parseSliceLog)
  return { ...page, slices: withTook(page.slices, log), ...(log && { slicesAt: log.at }) }
}

export async function stepPages(ctx: Ctx, task: Task): Promise<StepPage[]> {
  const pages: StepPage[] = []
  for (const [step, writer] of STEP_PAGES) {
    const name = folderDoc(step)
    // The page is the same for the same file text; a missing file is the empty page.
    const page = await docCache.read(ctx, taskDocPath(task, step), "step-page", (text) =>
      stepPage(step, writer, name, text),
    )
    const written = await withOldSlices(ctx, task, page ?? stepPage(step, writer, name, null))
    pages.push(await withWork(ctx, task, written))
  }
  return pages
}
