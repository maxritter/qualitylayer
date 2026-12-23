// The approved work a commit did not hold yet, followed until one does (approved-change.ts). A commit
// that takes in exactly the approved files becomes the approved head, so the person approves once. A
// record written before this was kept is read again once: "the base holds the approved head" said
// nothing while that head was only the commit the build started from.

import { createHash } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import { currentBranch, headSha } from "../git/repo.ts"
import type { Task } from "../task/store.ts"
import {
  type ApprovedChange,
  approvedChange,
  commitOfOpen,
  contentsNow,
  differing,
  dirtyPaths,
  holdsWork,
  missingIn,
  ownFiles,
} from "./approved-change.ts"
import { baseTips, commitOf, isAncestor, mergedBy } from "./landing-git.ts"
import { type LandingRecord, landingScope, onBase, updateRecord } from "./landing-record.ts"
import { readPullRequestRecord } from "./pr-record.ts"

const COMMITTED = { committed: true, open: {} }

const openOf = (record: LandingRecord) => record.change?.open ?? {}

/** Approved files wait for a commit. */
export const waitsForCommit = (record: LandingRecord): boolean =>
  Object.keys(openOf(record)).length > 0

/**
 * The commit the approved files would be committed on, when it is another one than the approved head:
 * a commit now takes everything below it along, whoever made it, so the person may approve it.
 */
export async function headUnder(
  ctx: Ctx,
  task: Task,
  record: LandingRecord,
): Promise<string | null> {
  if (record.landed !== null || !waitsForCommit(record)) return null
  const here = await currentBranch(ctx, task.repoRoot)
  if (record.branch !== null && !onBase(record) && here !== record.branch) return null
  const head = await headSha(ctx, task.repoRoot)
  return head === record.approvedHead ? null : head
}

/** Write what was read outside the lock, only while the record still speaks of the same approval. */
async function keep(
  ctx: Ctx,
  task: Task,
  read: LandingRecord,
  change: (fresh: LandingRecord) => LandingRecord,
): Promise<LandingRecord> {
  const expected = await landingScope(ctx, task, read)
  const kept = await updateRecord(ctx, task, async (fresh) =>
    fresh !== null &&
    fresh.landed?.at === read.landed?.at &&
    (await landingScope(ctx, task, fresh)) === expected
      ? change(fresh)
      : null,
  )
  return kept ?? read
}

/** The heads a commit of the approved files can be on: the task's branch, its request, the checkout. */
async function headsAfter(ctx: Ctx, task: Task, record: LandingRecord) {
  const root = task.repoRoot
  const here = await currentBranch(ctx, root)
  const pull = await readPullRequestRecord(ctx, task)
  const refs = [
    ...(record.branch === null ? [] : [{ ref: `refs/heads/${record.branch}`, on: record.branch }]),
    ...(pull?.head ? [{ ref: pull.head, on: record.branch }] : []),
    // A commit straight on the base is the landing itself (`heldByBase`), not a branch to follow.
    ...(here === null || here === record.branch || here === record.base
      ? []
      : [{ ref: "HEAD", on: here }]),
  ]
  const heads: { commit: string; on: string | null }[] = []
  for (const { ref, on } of refs) {
    const commit = await commitOf(ctx, root, ref)
    if (commit !== null && (await isAncestor(ctx, root, record.approvedHead, commit)))
      heads.push({ commit, on })
  }
  return heads
}

/**
 * The record once a commit holds the approved files as they were approved: the approval covers that
 * commit, on the branch it was made on. Unchanged while there is none.
 */
export async function takeCommit(
  ctx: Ctx,
  task: Task,
  record: LandingRecord,
  branchShared: (branch: string) => Promise<boolean>,
): Promise<LandingRecord> {
  if (record.landed !== null || !waitsForCommit(record)) return record
  for (const { commit: to, on } of await headsAfter(ctx, task, record)) {
    const shared = on === record.base || (on !== null && (await branchShared(on)))
    const range = { from: record.approvedHead, to, shared }
    const commit = await commitOfOpen(ctx, task.repoRoot, range, openOf(record))
    if (commit === null) continue
    return keep(ctx, task, record, ({ checked: _checked, ...fresh }) => ({
      ...fresh,
      approvedHead: commit,
      branch: on,
      change: COMMITTED,
    }))
  }
  return record
}

/**
 * Whether a record without work in its head can still be right: a base changed the task's own files
 * since the build began, or its branch is gone and nothing of it is left in the checkout.
 */
async function wentElsewhere(ctx: Ctx, task: Task, record: LandingRecord, open: string[]) {
  const files = [...new Set([...(await ownFiles(ctx, task)), ...open])]
  if (await baseChanged(ctx, task, record, files)) return true
  if (record.landed === null || record.branch === null || open.length > 0) return false
  return (await commitOf(ctx, task.repoRoot, `refs/heads/${record.branch}`)) === null
}

async function baseChanged(ctx: Ctx, task: Task, record: LandingRecord, files: string[]) {
  if (files.length === 0) return false
  for (const target of await baseTips(ctx, task.repoRoot, record)) {
    const same = await ctx.git.run(task.repoRoot, [
      "diff",
      "--quiet",
      record.approvedHead,
      target,
      "--",
      ...files.map((path) => `:(literal)${path}`),
    ])
    if (same.code === 1) return true
  }
  return false
}

/**
 * A record of an earlier version with what its approval covers added, once. It could say "landed"
 * about a head without work: that is taken back unless the work can have gone in another way.
 */
export async function corrected(
  ctx: Ctx,
  task: Task,
  record: LandingRecord,
): Promise<LandingRecord> {
  if (record.change !== undefined) return record
  if (record.landed !== null && record.landed.how !== "contains") return record
  const change = await approvedChange(ctx, task, record.approvedHead).catch(() => null)
  if (change === null) return record
  // A head with work is judged as before: what is changed in the checkout now may be another task's.
  if (change.committed) return keep(ctx, task, record, (fresh) => ({ ...fresh, change: COMMITTED }))
  if (await wentElsewhere(ctx, task, record, Object.keys(change.open)))
    return keep(ctx, task, record, (fresh) => ({ ...fresh, change: COMMITTED }))
  return keep(ctx, task, record, ({ checked: _checked, ...fresh }) => ({
    ...fresh,
    change,
    landed: null,
  }))
}

/** Whether a base holds every approved file as approved, though no commit of the task was seen. */
async function heldByBase(ctx: Ctx, task: Task, record: LandingRecord, targets: string[]) {
  const root = task.repoRoot
  const work = record.change?.committed === true
  for (const target of targets) {
    if ((await missingIn(ctx, root, target, openOf(record)))?.length !== 0) continue
    if (!work) return true
    const rest = await mergedBy(ctx, root, record, null, [target])
    if (rest === "contains" || rest === "same-tree") return true
  }
  return false
}

/**
 * How git shows the work landed. A head without work never lands: the base has always held it. The
 * task's own later commits (`tip`) can bring the work, and then they are what must be there.
 */
export async function landedBy(
  ctx: Ctx,
  task: Task,
  record: LandingRecord,
  tip: string | null,
  targets: string[],
): Promise<Awaited<ReturnType<typeof mergedBy>>> {
  if (waitsForCommit(record))
    return (await heldByBase(ctx, task, record, targets)) ? "same-tree" : null
  if (!(await landsWork(ctx, task, record, tip))) return null
  return mergedBy(ctx, task.repoRoot, record, tip, targets)
}

/** There is committed work to land: in the approved head, or in the commits made after it. */
export async function landsWork(
  ctx: Ctx,
  task: Task,
  record: LandingRecord,
  tip: string | null,
): Promise<boolean> {
  if (record.change?.committed !== false) return true
  return tip !== null && tip !== record.approvedHead && (await holdsWork(ctx, task, tip))
}

/**
 * The approved files no commit holds yet. `gone`: the checkout has none of them changed any more.
 * `changed`: the ones that hold something else now, and `now` naming exactly that, for the approval.
 */
export type Uncommitted = { files: string[]; gone: boolean; changed?: string[]; now?: string }

export async function uncommittedOf(
  ctx: Ctx,
  task: Task,
  record: LandingRecord,
  tip: string | null,
): Promise<Uncommitted | null> {
  if (!waitsForCommit(record)) return null
  const head = onBase(record) ? record.approvedHead : (tip ?? record.approvedHead)
  const files =
    (await missingIn(ctx, task.repoRoot, head, openOf(record))) ?? Object.keys(openOf(record))
  if (files.length === 0) return null
  const still = await dirtyPaths(
    ctx,
    task.repoRoot,
    files.map((path) => `:(literal)${path}`),
  )
  const gone = still.length === 0
  // Read once: what is named here is what the files are said to hold.
  const now = gone ? {} : await contentsNow(ctx, task.repoRoot, Object.keys(openOf(record)))
  const changed = gone ? [] : differing(now, openOf(record))
  return {
    files: files.sort((a, b) => a.localeCompare(b)),
    gone,
    ...(changed.length > 0 ? { changed, now: filesValue(now) } : {}),
  }
}

/** One value for what these files hold: `files:<sha256>`. */
export function filesValue(open: ApprovedChange["open"]): string {
  const rows = Object.entries(open).sort(([a], [b]) => (a < b ? -1 : 1))
  return `files:${createHash("sha256").update(JSON.stringify(rows)).digest("hex")}`
}
