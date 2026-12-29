// Which of the task's files a page was drawn on. A commit moves no byte, so it makes no page old; a
// later edit of the task's own code does. Tests and docs a reviewer adds do not count, unless the
// whole change is tests and docs.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { buildOwnPaths, buildRevision } from "../gate/revision.ts"
import { buildBase } from "../git/base.ts"
import { revisionPaths } from "../git/revision-paths.ts"
import { type SecondCode, secondCode, secondMoved } from "../git/second-code.ts"
import type { Task } from "../task/store.ts"
import { productionSpecs, zPaths } from "../verification-types.ts"
import { seenFile } from "./file-digest.ts"

export type PageCode = {
  /** The build's revision then: while it is the same, nothing else is read. */
  revision: string
  /** Each changed file with the digest of its bytes then. */
  files: Record<string, string>
  /** The same for the task's files in the Plan's other repositories. */
  second?: SecondCode
}

/** A file saved after the page was drawn: whatever it holds, the page does not show it. */
const LATER = "later"

async function changedFiles(ctx: Ctx, task: Task): Promise<string[] | null> {
  const base = await buildBase(ctx, task)
  if (base === null) return null
  const own = await buildOwnPaths(ctx, task)
  const local = own === null ? null : revisionPaths(task.repoRoot, own).local
  if (local !== null && local.length === 0) return []
  const listed = async (withoutTests: boolean): Promise<string[] | null> => {
    const specs = [...(local === null ? ["."] : []), ...productionSpecs(local ?? [], withoutTests)]
    const changed = await ctx.git.run(task.repoRoot, [
      ...["diff", "--name-only", "--no-renames", "--no-ext-diff", "-z", base],
      ...["--", ...specs],
    ])
    const fresh = await ctx.git.run(task.repoRoot, [
      ...["ls-files", "--others", "--exclude-standard", "-z", "--", ...specs],
    ])
    if (changed.code !== 0 || fresh.code !== 0) return null
    return [...new Set([...zPaths(changed.stdout), ...zPaths(fresh.stdout)])]
  }
  const production = await listed(true)
  return production !== null && production.length === 0 ? listed(false) : production
}

/** The task's code for a page drawn at `drawnAt`; null while there is no build to compare with. */
export async function codeAt(ctx: Ctx, task: Task, drawnAt: number): Promise<PageCode | null> {
  try {
    const revision = await buildRevision(ctx, task)
    const changed = await changedFiles(ctx, task)
    if (changed === null) return null
    const files: Record<string, string> = {}
    for (const path of changed) {
      const seen = await seenFile(ctx, join(task.repoRoot, path))
      files[path] =
        seen === null ? "missing" : seen.mtimeMs > drawnAt && drawnAt > 0 ? LATER : seen.digest
    }
    return { revision, files, second: await secondCode(ctx, task, true) }
  } catch {
    return null
  }
}

/** The task's files that changed after the page was drawn; null while it is current. */
export async function changedSince(
  ctx: Ctx,
  task: Task,
  code: PageCode | null,
): Promise<string[] | null> {
  if (code === null) return null
  const later = Object.keys(code.files).filter((path) => code.files[path] === LATER)
  try {
    const second = await secondMoved(ctx, task, code.second, true)
    if (later.length + second.length === 0 && (await buildRevision(ctx, task)) === code.revision)
      return null
    const now = (await changedFiles(ctx, task)) ?? []
    const moved = [...second]
    for (const path of new Set([...Object.keys(code.files), ...now])) {
      const digest = (await seenFile(ctx, join(task.repoRoot, path)))?.digest ?? "missing"
      if (code.files[path] !== digest) moved.push(path)
    }
    return moved.length > 0 ? moved.sort((a, b) => a.localeCompare(b)) : null
  } catch {
    return later.length > 0 ? later : null
  }
}
