// The change the Create pull request sheet is about: what the final review approved, as the landing
// record keeps it. A factory stage that publishes before any final review has no record and stands on
// the checkout as the sheet showed it, which its revision binds.

import { createHash } from "node:crypto"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { branchState, suggestedBranch } from "../git/branch.ts"
import { currentBranch, headSha } from "../git/repo.ts"
import type { Task } from "../task/store.ts"
import { type ApprovedChange, approvedChange } from "./approved-change.ts"
import { dirtyPaths, literal } from "./change-paths.ts"
import { contentsNow, differing } from "./file-contents.ts"
import { commitsSince, SINCE_LIMIT } from "./landing-commits.ts"
import { isAncestor } from "./landing-git.ts"
import { type LandingRecord, landingScope, readRecord } from "./landing-record.ts"
import { branchTip, currentRecord, stateOf } from "./landing-state.ts"
import { filesValue } from "./landing-uncommitted.ts"
import { stagePublication } from "./publish-text.ts"

/**
 * Why the change cannot be committed as it stands, and the way on: `since` to look at what was changed
 * or committed after the approval and approve it here, `review` where only the review can settle it.
 */
export type Blocked = { why: string; review?: true; since?: SinceApproval }

/**
 * What the checkout holds beyond the approval, and what approving it is bound to: the commit it stands
 * on, or for approved files that changed exactly what they hold now, with no commits to name.
 */
export type SinceApproval = {
  head: string
  scope: string
  commits: { sha: string; subject: string }[]
}

export type Subject = {
  head: string
  branch: string | null
  /** The branch the checkout is on, which a commit now goes to; null for none. */
  here: string | null
  base: string
  change: ApprovedChange
  record: LandingRecord | null
}

export const refuse = (message: string) => err({ code: "bad_args" as const, message })
export const said = (value: unknown) => (typeof value === "string" ? value.trim() : "")

/** What the final review approved, as the landing record keeps it. */
async function reviewedSubject(
  ctx: Ctx,
  task: Task,
  read: LandingRecord,
  here: string | null,
): Promise<Result<Subject>> {
  const record = await currentRecord(ctx, task, read)
  if (record.landed !== null) return refuse("This change has landed: there is nothing to create.")
  const base = record.base ?? (await branchState(ctx, task)).base
  if (base === null) return refuse("This repository has no main branch to open a request into.")
  const change = record.change ?? { committed: true, open: {} }
  return ok({ head: record.approvedHead, branch: record.branch, here, base, change, record })
}

/** The approved change as it stands: from the landing record, or for a stage's publication from the checkout. */
export async function subjectOf(ctx: Ctx, task: Task): Promise<Result<Subject>> {
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  const here = await currentBranch(ctx, task.repoRoot)
  // A publication that follows the final review is about what that review approved.
  const read =
    task.stage === "shipped" || stagePublication(run) ? await readRecord(ctx, task) : null
  if (read !== null) return reviewedSubject(ctx, task, read, here)
  if (!stagePublication(run)) return refuse("Approve the change before creating its pull request.")
  const head = await headSha(ctx, task.repoRoot)
  const base = (await branchState(ctx, task)).base
  if (head === null || base === null) return refuse("Git could not read this checkout.")
  return ok({
    head,
    branch: here,
    here,
    base,
    change: await approvedChange(ctx, task, head),
    record: null,
  })
}

/** One value for what the sheet shows; the checkout's branch counts while a commit still goes to it. */
export const revisionOf = (subject: Subject): string =>
  createHash("sha256")
    .update(
      JSON.stringify([
        subject.head,
        subject.branch,
        ...(uncommitted(subject).length > 0 ? [subject.here] : []),
        Object.entries(subject.change.open).sort(([a], [b]) => (a < b ? -1 : 1)),
      ]),
    )
    .digest("hex")

export const uncommitted = (subject: Subject) => Object.keys(subject.change.open)

/** Whether the click creates a branch first: the work stands on the base, or on none. */
export const needsBranch = (subject: Subject): boolean =>
  uncommitted(subject).length > 0 && (subject.here === null || subject.here === subject.base)

export async function freeBranch(ctx: Ctx, task: Task): Promise<string> {
  const name = suggestedBranch(task)
  for (let n = 1; n < 20; n++) {
    const offered = n === 1 ? name : `${name}-${n}`
    if ((await branchTaken(ctx, task, offered)) === false) return offered
  }
  return name
}

export async function branchTaken(ctx: Ctx, task: Task, name: string): Promise<boolean> {
  const found = await ctx.git.run(
    task.repoRoot,
    ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`],
    { fresh: true },
  )
  return found.code === 0
}

/** Why the approved files cannot be committed from this checkout now. */
export async function blockedBy(ctx: Ctx, task: Task, subject: Subject): Promise<Blocked | null> {
  if (uncommitted(subject).length === 0) return null
  const { branch, here, base } = subject
  if (branch !== null && branch !== base && here !== branch)
    return {
      why: `This change was approved on ${branch}; the checkout is on ${here ?? "no branch"}. Switch back to ${branch} first.`,
    }
  const { open } = subject.change
  // Read once: what is counted here is what approving it is bound to.
  const now = await contentsNow(ctx, task.repoRoot, Object.keys(open))
  const changed = differing(now, open)
  if (changed.length === 0) return movedOn(ctx, task, subject)
  const why = `${changed.length === 1 ? changed[0] : `${changed.length} files`} changed after your approval.`
  if (!(await approvableHere(ctx, task, subject))) return { why, review: true }
  const scope = await landingScope(ctx, task, subject.record)
  return { why, since: { head: filesValue(now), scope, commits: [] } }
}

/** Changed files are approved on the landing record, while the checkout still has any of them changed. */
async function approvableHere(ctx: Ctx, task: Task, subject: Subject): Promise<boolean> {
  if (subject.record === null || task.stage !== "shipped") return false
  return (await dirtyPaths(ctx, task.repoRoot, literal(uncommitted(subject)))).length > 0
}

/** Commits made after the approval that this request leaves out, as none of its files waits for them. */
export async function laterThan(
  ctx: Ctx,
  task: Task,
  { record, change }: Subject,
): Promise<SinceApproval | null> {
  if (record === null || task.stage !== "shipped" || Object.keys(change.open).length > 0)
    return null
  const { scope, since } = await stateOf(ctx, task, record, await branchTip(ctx, task, record))
  const [newest] = since
  if (newest === undefined || scope === undefined) return null
  return { head: newest.sha, scope, commits: since.map(({ sha, subject }) => ({ sha, subject })) }
}

/**
 * The checkout stands on another commit than the approved one. A commit made now would take every
 * commit below it along, so the person looks at them first.
 */
async function movedOn(ctx: Ctx, task: Task, subject: Subject): Promise<Blocked | null> {
  const root = task.repoRoot
  const head = await headSha(ctx, root)
  if (head === null) return { why: "Git could not read this checkout's commit." }
  if (head === subject.head) return null
  const at = subject.head.slice(0, 7)
  const since = {
    head,
    scope: await landingScope(ctx, task, subject.record),
    commits: (await commitsSince(ctx, root, subject.head, head)).map(({ sha, subject }) => ({
      sha,
      subject,
    })),
  }
  if (!(await isAncestor(ctx, root, subject.head, head)))
    return {
      why: `The checkout no longer holds ${at}, the commit you approved on. It is at ${head.slice(0, 7)} now.`,
      since,
    }
  const count = since.commits.length
  const made =
    count === 1 ? "1 commit was" : `${count < SINCE_LIMIT ? "" : "At least "}${count} commits were`
  return {
    why: `${made} made here after you approved, and would go out with your files.`,
    since,
  }
}
