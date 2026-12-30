// The drawn page an approval of the Plan covers. Only the person approves a page: their approval, or
// an amendment in their words, binds the page as it is then. An agent's amendment may not bind another
// one, so its own copy is kept to put back.

import { cp, rm } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { parseDoc, patchFrontmatter } from "../docs/frontmatter.ts"
import { folderDoc } from "../docs/names.ts"
import { keepDecidedPage } from "../stop/decision.ts"
import { stopPageName } from "../stop/names.ts"
import { lookAtStopPage, type StopPageLook } from "../stop/page.ts"
import { PAGE_FIELD, type PageStamp, pageStamp, readPageStamp } from "../stop/page-stamp.ts"
import { planStop, type Stop } from "../stop/stops.ts"
import type { Task } from "../task/store.ts"

const planPath = (task: Pick<Task, "dir">) => join(task.dir, folderDoc("plan"))

async function planPageNow(ctx: Ctx, task: Task): Promise<StopPageLook> {
  const stop = await planStop(ctx, task)
  return stop === null ? { page: null } : lookAtStopPage(ctx, task, stop.id)
}

/**
 * Name the page in the Plan's front matter, before the approval's digest is taken from it: `page` when
 * the approval says which one the person saw, else the page as it is now. `again`: a new approval of
 * the whole Plan, which a page that is gone is no part of any more. A page that is there and shows
 * nothing is no part of either.
 */
export async function bindApprovedPage(
  ctx: Ctx,
  task: Task,
  doc: string,
  { again, page: seen }: { again: boolean; page?: PageStamp | null | undefined },
): Promise<void> {
  if (doc !== folderDoc("plan")) return
  const text = await ctx.fs.readFile(planPath(task))
  const named = parseDoc(text).frontmatter?.[PAGE_FIELD]
  const look = await planPageNow(ctx, task)
  const page = seen === undefined ? look.page : seen
  const now = page === null ? null : pageStamp(page)
  const absent = !again && look.file === undefined
  if (now === named || (now === null && (absent || (named ?? null) === null))) return
  await ctx.fs.writeFile(planPath(task), patchFrontmatter(text, { [PAGE_FIELD]: now }))
}

const sourceCopy = (task: Pick<Task, "runtimeDir">, stop: Pick<Stop, "id">) =>
  join(task.runtimeDir, "stop-pages", `${stopPageName(stop.id)}.source`)

/** Keep the approved page twice: as the person read it, to compare, and its own files, to put back. */
export async function keepApprovedPage(ctx: Ctx, task: Task): Promise<void> {
  const stop = await planStop(ctx, task)
  if (stop === null) return
  const approved = await approvedStamp(ctx, task)
  await keepDecidedPage(ctx, task, stop, { copy: "approved", version: approved })
  const { page } = await planPageNow(ctx, task)
  if (approved === null || page === null) return
  const copy = sourceCopy(task, stop)
  try {
    await rm(copy, { recursive: true, force: true })
    if (page.digest !== approved.digest) return
    const [from, to] = page.folder
      ? [dirname(page.path), join(copy, page.name)]
      : [page.path, join(copy, `${page.name}.html`)]
    await cp(from, to, { recursive: true })
  } catch {
    // Without its files the refusal below names no copy; the approval stands either way.
  }
}

export async function approvedStamp(ctx: Ctx, task: Task): Promise<PageStamp | null> {
  if (!(await ctx.fs.exists(planPath(task)))) return null
  return readPageStamp(parseDoc(await ctx.fs.readFile(planPath(task))).frontmatter?.[PAGE_FIELD])
}

/**
 * The approved page when the one on disk differs from it, or cannot be shown any more; `copy` holds
 * its files to put back. One that is not here at all is no change: another computer has no pages.
 */
export async function movedPage(
  ctx: Ctx,
  task: Task,
): Promise<{ file: string; copy: string | null } | null> {
  const [stop, approved] = [await planStop(ctx, task), await approvedStamp(ctx, task)]
  if (stop === null || approved === null) return null
  const { page, file } = await lookAtStopPage(ctx, task, stop.id)
  if (file === undefined || page?.digest === approved.digest) return null
  const copy = sourceCopy(task, stop)
  return { file: approved.file, copy: (await ctx.fs.exists(copy)) ? copy : null }
}
