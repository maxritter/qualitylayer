import { join } from "node:path"
import type { Ctx } from "../../../ctx.ts"
import { editsDir, KEEP_MS, readEdits, type SessionEdits } from "./records.ts"

async function readSessionEditFiles(ctx: Ctx, repoId: string): Promise<SessionEdits[]> {
  let names: string[]
  try {
    names = await ctx.fs.readdir(editsDir(ctx, repoId))
  } catch {
    return []
  }
  const rows: SessionEdits[] = []
  for (const name of names.filter((n) => n.endsWith(".json"))) {
    const edits = await readEdits(ctx, join(editsDir(ctx, repoId), name))
    if (edits !== null) rows.push(edits)
  }
  return rows
}

/** The files sessions building `task` edited in this repository. */
export async function ownEdits(
  ctx: Ctx,
  repo: { id: string; root: string },
  task: string,
): Promise<string[]> {
  const now = ctx.clock.now()
  const own = new Set<string>()
  for (const edits of await readSessionEditFiles(ctx, repo.id)) {
    if (edits.task !== task) continue
    for (const [path, at] of Object.entries(edits.files)) if (now - at < KEEP_MS) own.add(path)
  }
  return [...own].sort((a, b) => a.localeCompare(b))
}

/** Whether a shell command of this task's sessions committed something in this repository. */
export const committedByTask = async (ctx: Ctx, repoId: string, task: string): Promise<boolean> =>
  (await readSessionEditFiles(ctx, repoId)).some(
    (edits) => edits.task === task && Object.keys(edits.commits ?? {}).length > 0,
  )

/** When this task's sessions last edited each file: what the build is touching, read off its hooks. */
export async function ownEditTimes(
  ctx: Ctx,
  repo: { id: string },
  task: string,
): Promise<Map<string, number>> {
  const times = new Map<string, number>()
  const now = ctx.clock.now()
  for (const edits of await readSessionEditFiles(ctx, repo.id)) {
    if (edits.task !== task) continue
    for (const [path, at] of Object.entries(edits.files))
      if (now - at < KEEP_MS && at > (times.get(path) ?? 0)) times.set(path, at)
  }
  return times
}

/** The task whose session last edited each file after `since`; a file no session is known to have edited is not here. */
export async function lastEditors(
  ctx: Ctx,
  repo: { id: string },
  since: number,
): Promise<Map<string, string>> {
  const last = new Map<string, { task: string; at: number }>()
  for (const { task, files } of await readSessionEditFiles(ctx, repo.id))
    for (const [path, at] of Object.entries(files))
      if (at > Math.max(since, last.get(path)?.at ?? 0)) last.set(path, { task, at })
  return new Map([...last].map(([path, { task }]) => [path, task]))
}

/**
 * The files sessions of other tasks edited in this repository and no session of `task` ever did:
 * another build's work on the same branch, which this task's review leaves out of its diff. A file
 * both touched stays in, so the review never hides an edit of this task's own.
 */
export async function otherTasksOnly(
  ctx: Ctx,
  repo: { id: string; root: string },
  task: string,
): Promise<string[]> {
  const now = ctx.clock.now()
  const own = new Set<string>()
  const others = new Set<string>()
  for (const edits of await readSessionEditFiles(ctx, repo.id)) {
    for (const [path, at] of Object.entries(edits.files))
      if (now - at < KEEP_MS) (edits.task === task ? own : others).add(path)
  }
  return [...others].filter((path) => !own.has(path)).sort((a, b) => a.localeCompare(b))
}
