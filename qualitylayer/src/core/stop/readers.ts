// The drawn pages as an agent reads them. A page with fonts and pictures inside runs to hundreds of
// kilobytes no reader can use: they are left out of the copy an agent gets, which holds every word.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { approvedPlanPage } from "./approved-digest.ts"
import { stopPageName } from "./names.ts"
import { readStopPage } from "./page.ts"
import { readPageCopy, readStopRecord } from "./record.ts"
import { finalStop, planStop, type Stop } from "./stops.ts"

/** `plan`: the page the person approved, or is about to. `result`: the page of what was built. */
export type ReaderPage = "plan" | "result"

const EMBEDDED = /data:[a-z]+\/[a-z0-9.+-]+(?:;[a-z0-9=-]+)*,[^"')\s>]{400,}/gi

const withoutEmbedded = (html: string): string => html.replace(EMBEDDED, () => "data:left-out")

async function lightCopy(ctx: Ctx, task: Task, stop: Stop, html: string): Promise<string> {
  const dir = join(task.runtimeDir, "stop-pages")
  const path = join(dir, `${stopPageName(stop.id)}.read.html`)
  await ctx.fs.mkdir(dir)
  await ctx.fs.atomicWrite(path, html)
  return path
}

/** The approved Plan page: the file while it still is that version, else the copy kept then. */
async function approvedPage(ctx: Ctx, task: Task, stop: Stop, digest: string) {
  const page = await readStopPage(ctx, task, stop.id)
  if (page?.digest === digest)
    return { path: page.path, digest, source: await ctx.fs.readFile(page.path) }
  const kept = (await readStopRecord(ctx, task, stop.id))?.approved?.digest === digest
  const source = kept ? await readPageCopy(ctx, task, stop.id, "approved") : null
  return source === null ? null : { path: null, digest, source }
}

/**
 * What a reader measures by. An approved Plan is the page in its approval, or none: never one drawn
 * since. While the Plan is planned, and for the result, it is the page as it is now.
 */
async function pageFor(ctx: Ctx, task: Task, which: ReaderPage, stop: Stop) {
  const agreed =
    which === "plan" && task.stage !== "plan" ? await approvedPlanPage(ctx, task) : undefined
  if (agreed === null) return null
  if (agreed !== undefined) return approvedPage(ctx, task, stop, agreed)
  const page = await readStopPage(ctx, task, stop.id)
  return page === null
    ? null
    : { path: page.path, digest: page.digest, source: await ctx.fs.readFile(page.path) }
}

/** The page's text and the file an agent opens for it; null while there is none. */
export async function pageForReader(
  ctx: Ctx,
  task: Task,
  which: ReaderPage,
): Promise<{ path: string; digest: string; html: string } | null> {
  const stop = await (which === "plan" ? planStop : finalStop)(ctx, task)
  const page = stop === null ? null : await pageFor(ctx, task, which, stop)
  if (stop === null || page === null) return null
  const html = withoutEmbedded(page.source)
  const path =
    page.path !== null && html === page.source ? page.path : await lightCopy(ctx, task, stop, html)
  return { path, digest: page.digest, html }
}

/** The files of the pages a reader gets, the approved one first; a page never stops a reader. */
export async function readerPages(
  ctx: Ctx,
  task: Task,
  wanted: readonly ReaderPage[],
): Promise<string[]> {
  const paths: string[] = []
  for (const which of wanted) {
    const page = await pageForReader(ctx, task, which).catch(() => null)
    if (page !== null) paths.push(page.path)
  }
  return paths
}
