// Deciding whether a counted pass's code moved due to the task's own changes.

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { buildOwnPaths, buildRevision, fileRevision } from "./gate/revision.ts"
import { revisionPaths } from "./git/revision-paths.ts"
import { secondMoved } from "./git/second-code.ts"
import {
  keptOwnChanges,
  type OwnChanges,
  ownEditTimes,
  ownRecordSpan,
} from "./git/session-edits.ts"
import type { Task } from "./task/store.ts"
import { asJudged, combinedCodeCurrent, committedObjects } from "./verification-git.ts"
import { looseOwn, restore, theirLoose } from "./verification-loose.ts"
import {
  collectOwnTouchState,
  findUnobservedDoubtful,
  resolveJudgedTime,
} from "./verification-moves-evidence.ts"
import { codeCommittedSinceJudged } from "./verification-receipt.ts"
import {
  type Assignment,
  headNow,
  OBJECT_ID,
  productionSpecs,
  zPaths,
} from "./verification-types.ts"

const FRESH = { fresh: true } as const

/** The files and commits behind "the code changed", in words. */
async function codeMovedWords(
  ctx: Ctx,
  task: Task,
  receipt: Assignment,
  uncommitted: string[] = [],
): Promise<string> {
  const head = receipt.head
  const now = await ctx.git.run(task.repoRoot, ["rev-parse", "HEAD"]).catch(() => null)
  const at = now?.code === 0 ? now.stdout.trim() : ""
  let files: string[] = []
  if (head !== undefined && at !== "") {
    const own = await buildOwnPaths(ctx, task).catch(() => null)
    const local = own === null ? [] : revisionPaths(task.repoRoot, own).local
    const scope = local.length > 0 ? local.map((path) => `:(literal)${path}`) : ["."]
    const changed = await ctx.git
      .run(task.repoRoot, [
        "diff",
        "--name-only",
        head,
        at,
        "--",
        ...scope,
        ":(exclude)docs/plans/**",
      ])
      .catch(() => null)
    if (changed?.code === 0) files = changed.stdout.split("\n").filter((line) => line.trim() !== "")
  }
  // What the task's own files hold uncommitted comes first: it is what a commit would settle.
  files = [...new Set([...uncommitted, ...files])]
  const range = head !== undefined && at !== "" ? ` (${head.slice(0, 7)} to ${at.slice(0, 7)})` : ""
  const named = files.slice(0, 3).join(", ")
  const more = files.length > 3 ? ` and ${files.length - 3} more` : ""
  return `The code changed after the judge ruled${range}${named === "" ? "" : `: ${named}${more}`}`
}

async function sampleTreeChanges(
  ctx: Ctx,
  task: Task,
  params: {
    head: string
    local: string[]
    combined: boolean
    judgedFiles: Record<string, string>
  },
): Promise<{ loose: Set<string>; committed: Set<string>; changed: string[] } | null> {
  const { head, local, combined, judgedFiles } = params
  const specs = productionSpecs(local, combined)
  const names = ["diff", "--name-only", "-z", "--no-ext-diff", "--no-textconv"]
  const run = (args: string[]) => ctx.git.run(task.repoRoot, [...args, "--", ...specs], FRESH)
  const [sinceJudged, uncommitted, untracked, committed] = await Promise.all([
    run([...names, head]),
    run([...names, "HEAD"]),
    run(["ls-files", "--others", "--exclude-standard", "-z"]),
    run([...names, head, "HEAD"]),
  ])
  if ([sinceJudged, uncommitted, untracked, committed].some((result) => result.code !== 0))
    return null
  const loose = new Set([...zPaths(uncommitted.stdout), ...zPaths(untracked.stdout)])
  const changed: string[] = []
  const candidates = new Set([
    ...zPaths(sinceJudged.stdout),
    ...zPaths(untracked.stdout),
    ...Object.keys(judgedFiles),
  ])
  for (const path of candidates) {
    const was = judgedFiles[path]
    if (was !== undefined && was === (await fileRevision(ctx, join(task.repoRoot, path)))) continue
    changed.push(path)
  }
  return { loose, committed: new Set(zPaths(committed.stdout)), changed }
}

async function classifyChangedPaths(
  ctx: Ctx,
  task: Task,
  params: {
    head: string
    receipt: Assignment
    judgedFiles: Record<string, string>
    kept: OwnChanges
    own: Set<string>
    sample: { loose: Set<string>; committed: Set<string>; changed: string[] }
    objects: ReturnType<typeof committedObjects>
  },
): Promise<string[] | null> {
  const { head, receipt, judgedFiles, kept, own, sample, objects } = params
  const { changed, loose, committed } = sample
  if (changed.length === 0) return null
  const mine = changed.filter((path) => own.has(path))
  if (mine.length > 0) return mine
  const open = changed.filter((path) => loose.has(path))
  const theirs = await theirLoose(ctx, task, open, kept)
  if (receipt.observed !== true || !kept.complete) {
    const doubtful = await findUnobservedDoubtful(ctx, task, {
      head,
      changed,
      loose,
      theirs,
      receipt,
      objects,
    })
    return doubtful.length > 0 ? doubtful : null
  }
  // Read uncommitted by the judge, different now, and neither uncommitted nor committed since.
  const takenBack = changed.filter(
    (path) => judgedFiles[path] !== undefined && !loose.has(path) && !committed.has(path),
  )
  if (takenBack.length > 0) return takenBack
  const unclaimed = open.filter((path) => !theirs.has(path))
  return unclaimed.length > 0 ? unclaimed : null
}

async function resolveOwnMoves(
  ctx: Ctx,
  task: Task,
  params: {
    head: string
    receipt: Assignment
    judgedFiles: Record<string, string>
    kept: OwnChanges
    revisionMoved: boolean
  },
): Promise<string[] | null> {
  const { head, receipt, judgedFiles, kept, revisionMoved } = params
  const judged = await resolveJudgedTime(ctx, task, receipt)
  const owned = await buildOwnPaths(ctx, task)
  if (judged === null || owned === null) return []
  const objects = committedObjects(ctx, task)
  const repo = { id: task.repoId, root: task.repoRoot }
  const [times, span, headBefore] = await Promise.all([
    ownEditTimes(ctx, repo, task.slug),
    ownRecordSpan(ctx, repo, task.slug),
    headNow(ctx, task),
  ])
  const touchState = await collectOwnTouchState(ctx, task, {
    head,
    judged,
    receipt,
    kept,
    times,
    spanCommits: span.commits,
    objects,
  })
  if (touchState === null) return []
  const scope = revisionPaths(task.repoRoot, [
    ...new Set([...owned, ...times.keys(), ...touchState.touched]),
  ])
  if (revisionMoved && scope.external.length > 0) return scope.external
  const sample =
    scope.local.length > 0 && scope.local.length <= 4096
      ? await sampleTreeChanges(ctx, task, {
          head,
          local: scope.local,
          combined: receipt.combined === true,
          judgedFiles,
        })
      : null
  if (sample === null) return []
  await restore(ctx, task, {
    receipt,
    seen: kept,
    head: headBefore,
    back: [...touchState.own].filter((path) => !sample.changed.includes(path)),
  })
  return classifyChangedPaths(ctx, task, {
    head,
    receipt,
    judgedFiles,
    kept,
    own: touchState.own,
    sample,
    objects,
  })
}

/**
 * Only the task's own changes withdraw its pass (Max, 10 November 2026): in a shared checkout
 * another session's commit to a file the task also names is not the task's change.
 */
async function ownMoves(
  ctx: Ctx,
  task: Task,
  params: {
    receipt: Assignment
    judgedFiles: Record<string, string>
    kept: OwnChanges
    revisionMoved: boolean
  },
): Promise<string[] | null> {
  try {
    const head = params.receipt.head
    if (head === undefined || !OBJECT_ID.test(head)) return []
    return await resolveOwnMoves(ctx, task, { ...params, head })
  } catch {
    return []
  }
}

async function codeDiffersFromJudged(
  ctx: Ctx,
  task: Task,
  params: {
    receipt: Assignment
    revision: string
    landed: boolean
    kept: OwnChanges
  },
): Promise<boolean> {
  const { receipt, revision, landed, kept } = params
  const sessions = await ownRecordSpan(ctx, { id: task.repoId }, task.slug)
  const ownSince = !kept.complete || kept.files.size + kept.commits.size + sessions.commits.size > 0
  return (
    landed ||
    ownSince ||
    (receipt.revision !== revision && !(await combinedCodeCurrent(ctx, task, receipt))) ||
    (await codeCommittedSinceJudged(ctx, task))
  )
}

/** What moved the code the counted pass was judged on, or null while it still covers the code. */
export async function codeMoved(ctx: Ctx, task: Task, receipt: Assignment): Promise<string | null> {
  const second = await secondMoved(ctx, task, receipt.secondCode, receipt.combined === true)
  return second.length > 0
    ? codeMovedWords(ctx, task, receipt, second)
    : codeMovedHere(ctx, task, receipt)
}

/** The same for the task's own checkout. */
async function codeMovedHere(ctx: Ctx, task: Task, receipt: Assignment): Promise<string | null> {
  const revision = await buildRevision(ctx, task).catch(() => null)
  if (revision === null) return "The code could not be compared with the code the judge ruled on"
  const loose = await looseOwn(ctx, task, receipt.combined === true)
  // A judge handed a clean checkout read the commit, so it read nothing uncommitted.
  const unread: Record<string, string> | null = receipt.loose === undefined ? {} : null
  const judged =
    loose === null
      ? null
      : (receipt.looseFiles ?? (loose.digest === receipt.loose ? loose.files : unread))
  if (loose === null || judged === null) return codeMovedWords(ctx, task, receipt, loose?.paths)
  const differing = loose.paths.filter((path) => loose.files[path] !== judged[path])
  // Uncommitting changes no code: a file that holds what the judged commit held is as judged.
  const same = differing.length > 0 ? await asJudged(ctx, task, receipt, differing) : []
  const edited = differing.filter((path) => !same.includes(path))
  if (edited.length > 0) return codeMovedWords(ctx, task, receipt, edited)
  const landed = Object.keys(judged).some((path) => loose.files[path] === undefined)
  const kept = await keptOwnChanges(ctx, task.runtimeDir)
  if (!(await codeDiffersFromJudged(ctx, task, { receipt, revision, landed, kept }))) return null
  const own = await ownMoves(ctx, task, {
    receipt,
    judgedFiles: judged,
    kept,
    revisionMoved: receipt.revision !== revision,
  })
  return own === null ? null : codeMovedWords(ctx, task, receipt, own)
}
