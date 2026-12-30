// What the last passed `done` found and the person's review shows: the commit it stood on, every file of
// the change, and what each uncommitted one held. The approval covers exactly this, so a file that turns
// up afterwards, or an edit of a reviewed one, never goes out unseen.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { CodeNow } from "../done/runs.ts"
import { headSha } from "../git/repo.ts"
import type { Task } from "../task/store.ts"
import { type Contents, contentsNow } from "./file-contents.ts"

export type Reviewed = {
  head: string
  /** Every path of the change, committed since the base or not. */
  files: string[]
  /** The files no commit held then, each with its content. */
  open: Contents
  /** The code its proof stood on. */
  code: CodeNow
}

const reviewedPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "reviewed.json")

/** Null for a review 16.0 opened, or before the first pass. */
export async function readReviewed(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<Reviewed | null> {
  try {
    return JSON.parse(await ctx.fs.readFile(reviewedPath(task))) as Reviewed
  } catch {
    return null
  }
}

/** Keep the change as it passed: `own` is all of it, `open` its uncommitted files. */
export async function keepReviewed(
  ctx: Ctx,
  task: Task,
  { own, open, code }: { own: string[]; open: string[]; code: CodeNow },
): Promise<void> {
  const head = await headSha(ctx, task.repoRoot)
  if (head === null) return ctx.fs.remove(reviewedPath(task))
  const held = await contentsNow(ctx, task.repoRoot, open, true)
  const reviewed: Reviewed = { head, files: [...new Set([...own, ...open])], open: held, code }
  await ctx.fs.atomicWrite(reviewedPath(task), `${JSON.stringify(reviewed)}\n`)
}
