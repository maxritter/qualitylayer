// What changed since each review of a stage was last answered, for the brief of its second look. A
// reviewer that was handed the change and never answered has read nothing.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { FactoryReviewAssignment, ResolvedFactoryRun } from "../../factory-contracts.ts"
import { type Files, movedFiles } from "../done/reviews.ts"
import { fileRevision } from "../git/entry-revision.ts"
import type { Task } from "../task/store.ts"
import { answersOf } from "./stage-review-earlier.ts"

/** The code a review was handed last, after how many answers, and the code its last answer was given on. */
type Given = { handed: Files; answers: number; read?: Files | undefined }

/** `moved` is null where nobody knows; `keep` remembers what the reviews handed out now were given. */
export async function sinceRead(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  paths: ReadonlySet<string>,
) {
  const kept = join(task.runtimeDir, "review-files.json")
  const given: Record<string, Given> = await ctx.fs
    .readFile(kept)
    .then(JSON.parse)
    .catch(() => ({}))
  const now: Files = {}
  for (const path of paths) now[path] = await fileRevision(ctx, join(task.repoRoot, path))
  const readOf = (reviewId: string): Files | undefined => {
    const last = given[reviewId]
    return last && answersOf(run, reviewId) > last.answers ? last.handed : last?.read
  }
  return {
    moved: (reviewId: string): string[] | null => {
      const read = readOf(reviewId)
      return read === undefined ? null : movedFiles(read, now)
    },
    keep: async (fresh: readonly FactoryReviewAssignment[]): Promise<void> => {
      if (fresh.length === 0) return
      const handed = fresh.map(({ reviewId }): [string, Given] => [
        reviewId,
        { handed: now, answers: answersOf(run, reviewId), read: readOf(reviewId) },
      ])
      const all = { ...given, ...Object.fromEntries(handed) }
      await ctx.fs.atomicWrite(kept, `${JSON.stringify(all)}\n`)
    },
  }
}
