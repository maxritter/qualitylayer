// What changed since each review of a stage was last answered, for the brief of its second look. A
// reviewer that was handed the change and never answered has read nothing.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  ComponentCheckRecord,
  FactoryReviewAssignment,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import { leftNow, saidFixed } from "../done/left-open.ts"
import { type Files, movedFiles } from "../done/reviews.ts"
import { fileRevision } from "../git/entry-revision.ts"
import type { Task } from "../task/store.ts"
import { readAllVerdictEntries } from "../verdicts-read.ts"
import { taskCandidate } from "./candidate-digest.ts"
import { lastAnswer } from "./stage-review-earlier.ts"
import { stageChange } from "./stage-reviews.ts"

/** What each review was handed, by the digest of the code. */
type Given = Record<string, Record<string, Files>>

const keptPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "review-files.json")

const readGiven = (ctx: Ctx, task: Task): Promise<Given> =>
  ctx.fs
    .readFile(keptPath(task))
    .then(JSON.parse)
    .catch(() => ({}))

/** The assignments whose reviewer handed in an answer, also where a later one took its record's place. */
async function answeredIn(ctx: Ctx, task: Task, { attempts }: ResolvedFactoryRun) {
  const all = attempts.flatMap(({ reviewAssignments = [] }) => reviewAssignments)
  const lines = await Promise.all(all.map(({ id }) => readAllVerdictEntries(ctx, task, id)))
  return all.filter((_, at) => (lines[at]?.length ?? 0) > 0)
}

/** Whether one of these files holds something else than when the review of a record read it. */
export async function changedSinceRead(ctx: Ctx, task: Task, files: readonly string[]) {
  const given = await readGiven(ctx, task)
  const now: Files = {}
  for (const path of files) now[path] = await fileRevision(ctx, join(task.repoRoot, path))
  return ({ stepId, candidateDigest }: ComponentCheckRecord, file: string): boolean => {
    const read = given[stepId]?.[candidateDigest]?.[file]
    return read !== undefined && read !== now[file]
  }
}

/** What each of the factory's reviews that answered has read. */
export async function readByStages(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
): Promise<Files[]> {
  const given = await readGiven(ctx, task)
  return (await answeredIn(ctx, task, run)).flatMap(({ reviewId, candidateDigest }) => {
    const read = given[reviewId]?.[candidateDigest]
    return read === undefined ? [] : [read]
  })
}

/** The change as it is, its digest, and what happened since each review was read. */
export async function stageNow(ctx: Ctx, task: Task, run: ResolvedFactoryRun) {
  const change = await stageChange(ctx, task)
  const { digest, untracked } = await taskCandidate(ctx, task)
  const paths = new Set([...change.files, ...untracked.keys()])
  return { change, digest: digest.combinedDigest, since: await sinceRead(ctx, task, run, paths) }
}

/** `moved` is null where nobody knows; `keep` remembers what the reviews handed out now were given. */
async function sinceRead(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  paths: ReadonlySet<string>,
) {
  const given = await readGiven(ctx, task)
  // A file that left the change without a changed byte, as others' merged work does when a build moves to
  // its worktree, did not change since: what every file read before holds now is looked at, too.
  const before = Object.values(given).flatMap(Object.values)
  const held: Files = {}
  for (const path of new Set([...paths, ...before.flatMap(Object.keys)]))
    held[path] = await fileRevision(ctx, join(task.repoRoot, path))
  const holding = (wanted: Iterable<string>): Files =>
    Object.fromEntries([...wanted].map((path) => [path, held[path] ?? ""]))
  const now = holding(paths)
  const answered = await answeredIn(ctx, task, run)
  return {
    answered: new Set(answered.map(({ id }) => id)),
    left: await leftNow(ctx, task),
    fixed: await saidFixed(ctx, task),
    moved: (reviewId: string): string[] | null => {
      const read = given[reviewId]?.[lastAnswer(run, reviewId)?.candidateDigest ?? ""]
      return read === undefined
        ? null
        : movedFiles(read, holding(new Set([...paths, ...Object.keys(read)])))
    },
    keep: async (fresh: readonly FactoryReviewAssignment[]): Promise<void> => {
      if (fresh.length === 0) return
      const handed = fresh.map(({ reviewId, candidateDigest }) => [
        reviewId,
        { ...given[reviewId], [candidateDigest]: now },
      ])
      const all = { ...given, ...Object.fromEntries(handed) }
      await ctx.fs.atomicWrite(keptPath(task), `${JSON.stringify(all)}\n`)
    },
  }
}
