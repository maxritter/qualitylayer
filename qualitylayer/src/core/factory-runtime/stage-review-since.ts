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
  // A file that left the change without a changed byte, as others' merged work does when a build moves to
  // its worktree, did not change since: what every file read before holds now is looked at, too.
  const before = Object.values(given).flatMap(({ handed, read = {} }) => [handed, read])
  const held: Files = {}
  for (const path of new Set([...paths, ...before.flatMap(Object.keys)]))
    held[path] = await fileRevision(ctx, join(task.repoRoot, path))
  const holding = (wanted: Iterable<string>): Files =>
    Object.fromEntries([...wanted].map((path) => [path, held[path] ?? ""]))
  const now = holding(paths)
  const readOf = (reviewId: string): Files | undefined => {
    const last = given[reviewId]
    return last && answersOf(run, reviewId) > last.answers ? last.handed : last?.read
  }
  return {
    moved: (reviewId: string): string[] | null => {
      const read = readOf(reviewId)
      return read === undefined
        ? null
        : movedFiles(read, holding(new Set([...paths, ...Object.keys(read)])))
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
