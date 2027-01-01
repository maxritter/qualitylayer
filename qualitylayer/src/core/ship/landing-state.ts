import { basename, dirname } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { ownCommits } from "../git/own-commits.ts"
import type { RepoRef } from "../paths.ts"
import { listTasks, type Task } from "../task/store.ts"
import { landedBy, landsWork, takeCommit } from "./landing-change.ts"
import { commitsSince, describeCommits, type LandingCommit } from "./landing-commits.ts"
import { corrected } from "./landing-corrected.ts"
import { baseTips, commitOf, isAncestor, pushTarget } from "./landing-git.ts"
import {
  type LandedHow,
  type LandingRecord,
  landingScope,
  onBase,
  pendingOwn,
  recordUnreadable,
  updateRecord,
} from "./landing-record.ts"
import { type Uncommitted, uncommittedOf, waitsForCommit } from "./landing-uncommitted.ts"
import { readPullRequestRecord } from "./pr-record.ts"

export type LandingState = {
  scope?: string
  state: "landing" | "landed"
  how?: LandedHow
  at?: number
  base: string | null
  branch: string | null
  /** Null only for a `legacy` task. */
  approvedHead: string | null
  /** Commits on the branch after the approved head, newest first, at most 50. */
  since: LandingCommit[]
  /** Where the branch stands on the remote, as git saw it at its last push or fetch. */
  pushed?: string
  /** The branch was rewritten after the approval (amend, rebase, force-push); `tip` is its head now. */
  rewritten?: true
  tip?: string
  uncommitted?: Uncommitted
  /** Nothing of the task was ever committed or left in the checkout: there is nothing to merge. */
  unchanged?: true
  /** Built on the base itself: where its commit still has to be pushed ("origin/main"). */
  pushTo?: string
}

/** The record as it stands now: an earlier version's put right, a commit of the approved files taken in. */
export async function currentRecord(
  ctx: Ctx,
  task: Task,
  read: LandingRecord,
): Promise<LandingRecord> {
  const record = await corrected(ctx, task, read)
  return takeCommit(ctx, task, record, (branch) => branchShared(ctx, task, branch))
}

/**
 * The head of the task's own work after the approval. On a branch, the branch's head. Built on the
 * base, later commits there belong to whoever made them: only the task's own `commit fix` commits
 * count, so the newest of those (or none) is its head.
 */
export async function branchTip(
  ctx: Ctx,
  task: Task,
  record: Pick<LandingRecord, "branch" | "base" | "own" | "approvedHead">,
): Promise<string | null> {
  if (onBase(record)) return pendingOwn(record).at(-1) ?? null
  if (record.branch === null) return null
  const tip = await ctx.git.run(
    task.repoRoot,
    ["rev-parse", "--verify", "--quiet", `refs/heads/${record.branch}^{commit}`],
    { fresh: true },
  )
  return tip.code === 0 ? tip.stdout.trim() || null : null
}

/** The merged pull request's head contains the approved head and the branch's current tip. */
async function mergedHolds(
  ctx: Ctx,
  cwd: string,
  head: string,
  record: LandingRecord,
  tip: string | null,
): Promise<boolean> {
  const merged = /^[0-9a-f]{7,64}$/i.test(head) ? await commitOf(ctx, cwd, head) : null
  if (merged === null || !(await isAncestor(ctx, cwd, record.approvedHead, merged))) return false
  return tip === null || (await isAncestor(ctx, cwd, tip, merged))
}

/**
 * Whether the merged pull request landed the task: only when its head holds what was approved and
 * everything on the branch since. A record kept from an earlier approval, or commits pushed after the
 * merge, fall through to what git shows.
 */
async function landedByRequest(
  ctx: Ctx,
  task: Task,
  record: LandingRecord,
  tip: string | null,
): Promise<boolean> {
  const pull = await readPullRequestRecord(ctx, task)
  // One merged while approved files waited for a commit did not carry them.
  if (pull?.state !== "merged" || waitsForCommit(record)) return false
  // One merged into another branch (staging, a release) has not landed in this base.
  if (record.base !== null && pull.base !== record.base) return false
  if (!(await mergedHolds(ctx, task.repoRoot, pull.head, record, tip))) return false
  return landsWork(ctx, task, record, tip ?? pull.head)
}

/**
 * How the work landed, or null. Git is asked only when the base tips or the branch tip moved since the
 * last answer (`checked`), so a task that never lands costs a few `rev-parse` calls per round.
 */
export async function detect(
  ctx: Ctx,
  task: Task,
  record: LandingRecord,
  tip: string | null,
): Promise<{ how: Exclude<LandedHow, "legacy" | "person"> | null; key: string | null }> {
  if (await landedByRequest(ctx, task, record, tip)) return { how: "pull-request", key: null }
  const targets = await baseTips(ctx, task.repoRoot, record)
  // The key names what was approved too: Approve change moves the approved head, so it asks again.
  const key = `${record.approvedHead}|${targets.join(",")}|${tip ?? ""}`
  if (record.checked === key) return { how: null, key: null }
  const how = await landedBy(ctx, task, record, tip, targets)
  // Git could not answer: nothing is kept as a "no", and the next round asks again.
  return how === "unknown" ? { how: null, key: null } : { how, key }
}

/** Another task of this project works on the same branch: it is not this task's own. */
async function branchShared(ctx: Ctx, task: Task, branch: string | null): Promise<boolean> {
  if (branch === null) return false
  try {
    // The project's id is the folder the task's records live under: …/projects/<id>/tasks/<slug>.
    const id = basename(dirname(dirname(task.runtimeDir)))
    const others = await listTasks(ctx, { root: task.repoRoot, id } as RepoRef)
    return others.some((other) => other.slug !== task.slug && other.branch === branch)
  } catch {
    return false
  }
}

/**
 * The commits after the approved head that are this task's own: the ones it registered (`commit
 * slice`, `commit fix`, also with `--commit` for a commit made by hand). On a branch several
 * sessions commit to, everyone else's commits are not changes to this task's approval and never
 * bring "changes since your approval" back (Max, 10 November 2026: four approvals of other
 * sessions' commits on one finished task).
 */
async function ownSince(
  ctx: Ctx,
  task: Task,
  record: LandingRecord,
  tip: string | null,
): Promise<LandingCommit[]> {
  const after = await commitsSince(ctx, task.repoRoot, record.approvedHead, tip)
  if (after.length === 0) return after
  const own = new Set([...(record.own ?? []), ...(await ownCommits(ctx, task))])
  if (after.every((commit) => own.has(commit.sha))) return after
  // A branch of the task's own: every commit on it is a change to what was approved, whoever made it.
  if (!(await branchShared(ctx, task, record.branch))) return after
  return after.filter((commit) => own.has(commit.sha))
}

/** What a landing task still lacks before a merge can bring it in: a commit, a push, or any change at all. */
async function standingOf(
  ctx: Ctx,
  task: Task,
  record: LandingRecord,
  tip: string | null,
): Promise<Pick<LandingState, "uncommitted" | "unchanged" | "pushTo">> {
  const uncommitted = await uncommittedOf(ctx, task, record, tip)
  if (uncommitted !== null) return { uncommitted }
  if (!waitsForCommit(record) && !(await landsWork(ctx, task, record, tip)))
    return { unchanged: true }
  if (!onBase(record) || record.base === null) return {}
  const pushTo = await pushTarget(ctx, task.repoRoot, record.base)
  return pushTo === null ? {} : { pushTo }
}

export async function stateOf(
  ctx: Ctx,
  task: Task,
  record: LandingRecord,
  tip: string | null,
): Promise<LandingState> {
  const base = {
    scope: await landingScope(ctx, task, record),
    base: record.base,
    branch: record.branch,
    approvedHead: record.approvedHead,
  }
  if (record.landed !== null)
    return { state: "landed", how: record.landed.how, at: record.landed.at, ...base, since: [] }
  const standing = await standingOf(ctx, task, record, tip)
  if (onBase(record))
    return {
      state: "landing",
      ...base,
      ...standing,
      since: await describeCommits(ctx, task.repoRoot, pendingOwn(record).reverse()),
    }
  // A branch rewritten after the approval (amend, rebase, force-push) has no commits "since" to
  // list, but its head is still a change the person has not seen: it is flagged, never hidden.
  const rewritten =
    tip !== null &&
    tip !== record.approvedHead &&
    !(await isAncestor(ctx, task.repoRoot, record.approvedHead, tip))
  const since = rewritten ? [] : await ownSince(ctx, task, record, tip)
  const pushed =
    since.length === 0
      ? null
      : await commitOf(ctx, task.repoRoot, `refs/remotes/origin/${record.branch}`)
  return {
    state: "landing",
    ...base,
    ...standing,
    since,
    ...(pushed === null ? {} : { pushed }),
    ...(rewritten ? { rewritten: true as const, tip } : {}),
  }
}

/** A task shipped before this record was closed at its approval and stays so: history does not change. */
export function legacyState(task: Task): LandingState {
  return {
    state: "landed",
    how: "legacy",
    base: null,
    branch: task.branch ?? null,
    approvedHead: null,
    since: [],
  }
}

/**
 * No readable record: an older task (closed, as before), or a record that failed to be written or
 * cannot be read, which is still landing with its approved head unknown. Mark as merged ends it.
 */
export async function withoutRecord(ctx: Ctx, task: Task): Promise<LandingState> {
  if (!(await recordUnreadable(ctx, task))) return legacyState(task)
  return {
    state: "landing",
    scope: await landingScope(ctx, task, null),
    base: null,
    branch: task.branch ?? null,
    approvedHead: null,
    since: [],
  }
}

/**
 * Asks git outside the lock; what it found is kept only if the record still speaks of the same
 * approval and nobody (Mark as merged, Approve change, a new approval) settled it meanwhile.
 */
export async function settle(
  ctx: Ctx,
  task: Task,
  record: LandingRecord,
  tip: string | null,
): Promise<LandingRecord> {
  const expected = await landingScope(ctx, task, record)
  const found = await detect(ctx, task, record, tip)
  if (found.how === null && found.key === null) return record
  const kept = await updateRecord(ctx, task, async (fresh) => {
    if (
      fresh === null ||
      fresh.landed !== null ||
      (await landingScope(ctx, task, fresh)) !== expected
    )
      return null
    return found.how !== null
      ? { ...fresh, landed: { how: found.how, at: ctx.clock.now() } }
      : { ...fresh, checked: found.key ?? undefined }
  })
  return kept ?? record
}
