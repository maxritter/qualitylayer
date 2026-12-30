// Which code a picture or an output shows: the build's, or, while nothing is changed yet, today's.

import type { Ctx } from "../../ctx.ts"
import { codeNow } from "../done/runs.ts"
import { revisionDigest } from "../gate/build-revision.ts"
import { buildRevision } from "../gate/revision.ts"
import { buildBase } from "../git/base.ts"
import { readBuildStart } from "../git/build-start.ts"
import { secondChanges } from "../git/implement-repository.ts"
import { headSha } from "../git/repo.ts"
import { buildOwnPaths, taskFiles } from "../git/task-change.ts"
import { readmeFrontmatter, type Task } from "../task/store.ts"
import { BEFORE, type EvidenceRow, isBefore } from "./screen-evidence.ts"

/** `content`: the same whatever commit holds the files, so a commit alone makes nothing older. */
export type TakenOn = Pick<EvidenceRow, "buildRevision" | "content">

/** Whether the build has changed nothing yet: no commit since it began, and no file of its own. */
async function untouched(ctx: Ctx, task: Task): Promise<boolean> {
  if ((await taskFiles(ctx, task)).own.length > 0) return false
  if ((await secondChanges(ctx, task)).length > 0) return false
  const head = await headSha(ctx, task.repoRoot)
  if (head !== null && head === (await readBuildStart(ctx, task))?.head) return true
  return (await buildOwnPaths(ctx, task))?.length === 0
}

/**
 * What the evidence is recorded against. Before the Plan is approved, and until the build changes a file,
 * it shows the state before the change: the commit that stands says so, in a form no build's revision ever
 * has.
 */
export async function takenOn(ctx: Ctx, task: Task): Promise<TakenOn> {
  const { base } = await readmeFrontmatter(ctx, task)
  if (typeof base !== "string" || base === "" || (await untouched(ctx, task)))
    return { buildRevision: `${BEFORE}${(await headSha(ctx, task.repoRoot)) ?? ""}` }
  const { revision, content } = await codeNow(ctx, task)
  return {
    buildRevision: revision ?? (await buildRevision(ctx, task)),
    ...(content === null ? {} : { content }),
  }
}

/** The revision a build without a change has. */
function emptyRevision(base: string): string {
  const revision = revisionDigest(base)
  revision.write("\0")
  return revision.finish([], [])
}

/** The evidence that shows the build's own work, without what was taken before it changed a file. */
export async function ofTheBuild(
  ctx: Ctx,
  task: Task,
  rows: readonly EvidenceRow[],
): Promise<EvidenceRow[]> {
  if (rows.length === 0) return []
  // Until version 17: a record of 16.0 does not say it itself; its revision is that of no change.
  const [base, start] = await Promise.all([
    buildBase(ctx, task).catch(() => null),
    readBuildStart(ctx, task),
  ])
  const none = new Set([base, start?.head].flatMap((each) => (each ? [emptyRevision(each)] : [])))
  return rows.filter((row) => !isBefore(row) && !none.has(row.buildRevision))
}
