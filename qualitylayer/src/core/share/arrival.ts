// Someone else's page is marked as theirs before any of it stands here. An opening that breaks off, even
// with the whole program, leaves nothing that looks like the person's own; what it left is cleared up
// at the next one.

import { lstat, readdir, rm } from "node:fs/promises"
import { join } from "node:path"
import type { Ctx, Result } from "../../ctx.ts"
import { firstVersion } from "./lineage.ts"
import { standsHere } from "./record-place.ts"
import { forgetPage, type SharedPage, saveSharedPage, sharedPage, sharedPages } from "./records.ts"
import type { Lineage, SharedComment } from "./types.ts"

export type Arriving = {
  title: string
  comments: SharedComment[]
  lineage?: Lineage | undefined
  /** The shared plan that brings this design. */
  from?: string
}

/** Runs `put` with the page marked. When it fails, what was known of the page before stands again. */
export async function arriving<T>(
  ctx: Ctx,
  { repoId, page }: { repoId: string; page: string },
  { title, comments, lineage, from }: Arriving,
  put: () => Promise<Result<T>>,
): Promise<Result<T>> {
  const before = await sharedPage(ctx, repoId, page)
  const at = ctx.clock.now()
  await saveSharedPage(ctx, repoId, {
    ...(before ?? { page, at, content: "", lineage: lineage ?? firstVersion("") }),
    title,
    received: { ...before?.received, at, comments, vetted: true, opening: true },
    ...(from ? { from } : {}),
  })
  const undo = () => (before ? saveSharedPage(ctx, repoId, before) : forgetPage(ctx, repoId, page))
  try {
    const done = await put()
    if (!done.ok) await undo()
    return done
  } catch (cause) {
    await undo()
    throw cause
  }
}

/** A folder that was being made: an opening takes seconds, so an old one has nobody at work on it. */
const HALF_MADE = /^\.ql-[0-9a-f]{12}$/
const LEFT_MS = 60 * 60 * 1000

const isLeft = ({ received }: SharedPage, now: number): boolean =>
  received?.opening === true && received.at < now - LEFT_MS

/** Clears away what an opening left that broke off: half a folder, and a mark for a page that never came. */
export async function clearBroken(ctx: Ctx, repoId: string, folder: string): Promise<void> {
  const now = ctx.clock.now()
  for (const name of await readdir(folder).catch(() => [])) {
    if (!HALF_MADE.test(name)) continue
    const path = join(folder, name)
    const seen = await lstat(path).catch(() => null)
    if (seen?.isDirectory() && seen.ctimeMs < now - LEFT_MS)
      await rm(path, { recursive: true, force: true })
  }
  for (const page of (await sharedPages(ctx, repoId)).filter((each) => isLeft(each, now)))
    if (!(await standsHere(ctx, repoId, page.page))) await forgetPage(ctx, repoId, page.page)
}
