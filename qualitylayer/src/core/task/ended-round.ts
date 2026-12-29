// A background run's documents once it is over. They stood in the repository's docs/plans while its
// agent worked; an agent repeats such runs, so they go to the task's own records and leave the
// checkout as it was.

import { existsSync, lstatSync } from "node:fs"
import { cp, rm } from "node:fs/promises"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type RepoRef, taskDir, taskRuntimeDir } from "../paths.ts"
import type { Task } from "./store.ts"

const keptIn = (runtimeDir: string) => join(runtimeDir, "documents")

/** Where a task's documents are: in the checkout, or in its records when it was such a run. */
export async function documentsOf(
  ctx: Ctx,
  repo: Pick<RepoRef, "root" | "id">,
  slug: string,
): Promise<string> {
  const here = taskDir(repo.root, slug)
  if (await ctx.fs.exists(here)) return here
  const kept = keptIn(taskRuntimeDir(ctx, repo.id, slug))
  return (await ctx.fs.exists(kept)) ? kept : here
}

/** Move them there; where that fails they stay, ignored by Git. */
export async function keepDocuments(task: Pick<Task, "dir" | "repoRoot" | "slug" | "runtimeDir">) {
  const kept = keptIn(task.runtimeDir)
  if (task.dir !== taskDir(task.repoRoot, task.slug) || existsSync(kept)) return
  try {
    if (!lstatSync(task.dir).isDirectory()) return
    await cp(task.dir, kept, { recursive: true, errorOnExist: true, force: false })
    await rm(task.dir, { recursive: true })
  } catch {
    if (existsSync(task.dir)) await rm(kept, { recursive: true, force: true })
  }
}
