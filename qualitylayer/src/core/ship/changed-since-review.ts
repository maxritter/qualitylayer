// Which files of a checked change are not as its last passed `done` found them, and which of them
// another task of this checkout changed: the person reads whose work moved it before they decide.

import type { Ctx } from "../../ctx.ts"
import { lastEditors } from "../git/session-edits/records.ts"
import { loadTask, readEvents, type Task } from "../task/store.ts"
import { openFiles } from "./approved-change.ts"
import { changedSince } from "./file-contents.ts"
import { readReviewed } from "./reviewed.ts"

/** A file that changed after the checks; `task` is the title of the other task that changed it last. */
export type ChangedFile = { path: string; task?: string }

export async function changedSinceReview(ctx: Ctx, task: Task): Promise<ChangedFile[]> {
  const reviewed = await readReviewed(ctx, task)
  if (reviewed === null) return []
  const later = (await openFiles(ctx, task)).filter((path) => !Object.hasOwn(reviewed.open, path))
  const paths = [...(await changedSince(ctx, task.repoRoot, reviewed.open)), ...later]
  const passed = (await readEvents(ctx, task)).findLast(
    ({ event, passed: held }) => event === "verify_result" && held === true,
  )
  const editors = await lastEditors(ctx, { id: task.repoId }, Number(passed?.ts ?? 0))
  const repo = { root: task.repoRoot, id: task.repoId }
  return Promise.all(
    paths.map(async (path) => {
      const by = editors.get(path)
      const other = by === undefined || by === task.slug ? null : await loadTask(ctx, repo, by)
      return { path, ...(other === null ? {} : { task: other.title }) }
    }),
  )
}
