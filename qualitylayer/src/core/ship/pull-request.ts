// The pull request of a reviewed change: found by `gh` for the branch, opened on the author's
// click. QualityLayer pushes and opens nothing by itself: this module is only called for a click,
// or to look.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { currentBranch } from "../git/repo.ts"
import { requestNumber } from "../integrations/review-destination.ts"
import type { PullRequestView } from "../review/summary.ts"
import type { Task } from "../task/store.ts"
import { ensureDraftDescription } from "./closing-record.ts"
// pr-notes posts and pr-threads reads through this module's `run`: they only call each other, never at load.
import { accessFor } from "./pr-access.ts"
import { describeChange, describePictured } from "./pr-body.ts"
import { recordSeen } from "./pr-life.ts"
import { postPullRequestNotes } from "./pr-notes.ts"
import { checkOf, readPullRequestRecord, recordPath, writePullRequestRecord } from "./pr-record.ts"
import { readConversation, remarkRowOf, rowOf } from "./pr-threads.ts"
import { readByGh } from "./pr-words.ts"
import { wrongBranch } from "./pull-request-commands.ts"
import {
  beforeTask,
  changesReviewOf,
  FIELDS,
  type GhPull,
  reviewersOf,
  stateOf,
  statsOf,
  viewOf,
  withRunOutput,
} from "./pull-request-gh.ts"
import { type ApprovedPush, pushAndOpen } from "./pull-request-push.ts"
import { ghInstalled, run } from "./pull-request-run.ts"

export {
  branchPushed,
  commandsFor,
  manualCommands,
  pullRequestPossible,
  wrongBranch,
} from "./pull-request-commands.ts"
export { ghInstalled, run } from "./pull-request-run.ts"

/** Looking is cheap for the Cockpit to ask for often, and slow for GitHub to answer. */
const LOOK_EVERY_MS = 30_000

const bad = (message: string) => err({ code: "bad_args" as const, message })

export async function storedUrl(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<string | null> {
  return (await readPullRequestRecord(ctx, task))?.url ?? null
}

/** Keep the address of the request opened for this task, with the branch and commit it was seen at. */
export async function remember(
  ctx: Ctx,
  task: Task,
  url: string,
  seen: { head?: string; branch?: string } = {},
): Promise<void> {
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(recordPath(task), `${JSON.stringify({ url, ...seen })}\n`)
  looked.delete(task.dir)
}

/**
 * A read of the pull request is kept with the task: its state, checks and, while it is open, the
 * threads that wait. A read of the threads that fails leaves the ones last known for this pull
 * request. The file is a note for the App; failing to write it never fails the read.
 */
async function keepRecord(ctx: Ctx, task: Task, pull: GhPull, branch: string): Promise<void> {
  try {
    const state = stateOf(pull)
    const earlier = await readPullRequestRecord(ctx, task)
    const same = earlier?.url === pull.url ? earlier : null
    const read =
      state === "open" ? await readConversation(ctx, task, pull.url) : { threads: [], remarks: [] }
    // Each new commenter is asked once whether they can write to the repository; the record keeps the answers.
    const access =
      read !== null ? await accessFor(ctx, task, pull.url, read, same?.access ?? {}) : same?.access
    const threads =
      read !== null ? read.threads.map((t) => rowOf(t, access)) : (same?.threads ?? [])
    const remarks =
      read !== null ? read.remarks.map((r) => remarkRowOf(r, access)) : (same?.remarks ?? [])
    const checks = (pull.statusCheckRollup ?? []).map(checkOf)
    await writePullRequestRecord(ctx, task, {
      url: pull.url,
      number: pull.number,
      ...(typeof pull.body === "string" ? { text: { title: pull.title, body: pull.body } } : {}),
      state,
      head: pull.headRefOid ?? "",
      base: pull.baseRefName ?? "",
      branch: pull.headRefName ?? branch,
      checks:
        state === "open"
          ? await withRunOutput(ctx, task, pull.url, checks, same?.checks ?? [])
          : checks,
      threads,
      remarks,
      changesRequested: state === "open" && pull.reviewDecision === "CHANGES_REQUESTED",
      ...(state === "open" && changesReviewOf(pull) !== undefined
        ? { changesReview: changesReviewOf(pull) as string }
        : {}),
      ...(state === "open" && (pull.mergeable ?? "").toUpperCase() === "CONFLICTING"
        ? { conflicting: true as const }
        : {}),
      reviewers: reviewersOf(pull),
      stats: statsOf(pull),
      ...(access !== undefined ? { access } : {}),
      readAt: ctx.clock.now(),
    })
    // Whoever made this read, a merge and the time something began to wait are noted from it.
    await recordSeen(ctx, task)
    // Comments left open at the approval go to the pull request as notes, whoever opened it: the
    // App, or the person with the git commands or on GitHub. Each goes once.
    if (state === "open") await postPullRequestNotes(ctx, task, pull.url)
  } catch {
    // The next read writes it again.
  }
}

const looked = new Map<string, { at: number; pr: PullRequestView | null }>()

/**
 * The task's pull request, from the address kept with it or else the one `gh` finds for the task's
 * own branch (`own`; the checkout's branch plays no part, and a task with no branch of its own and
 * no address follows nothing); null when there is none, or when `gh` is not there to ask.
 * Remembered for a short while.
 */
export async function pullRequestOf(
  ctx: Ctx,
  task: Task,
  fresh = false,
  own: string | undefined = task.branch,
): Promise<PullRequestView | null> {
  const known = looked.get(task.dir)
  if (!fresh && known !== undefined && ctx.clock.now() - known.at < LOOK_EVERY_MS) return known.pr
  const url = await storedUrl(ctx, task)
  if (url === null && own === undefined) {
    looked.set(task.dir, { at: ctx.clock.now(), pr: null })
    return null
  }
  const branch = own ?? (await currentBranch(ctx, task.repoRoot)) ?? "HEAD"
  let pr: PullRequestView | null = null
  const asked = url !== null ? [url] : own !== undefined ? [own] : []
  const seen =
    url !== null && !readByGh(url)
      ? null
      : await run(ctx, task.repoRoot, ["gh", "pr", "view", ...asked, "--json", FIELDS])
  if (seen !== null && seen.code === 0) {
    try {
      const pull = JSON.parse(seen.stdout) as GhPull
      // One this module opened and remembered is the task's; one found by the branch must come from
      // that branch (a name can also match another repository's) and after the task began.
      if (url === null && (pull.headRefName !== own || beforeTask(pull, task))) pr = null
      else {
        pr = viewOf(pull, branch)
        await keepRecord(ctx, task, pull, branch)
      }
    } catch {
      pr = null
    }
  }
  // Without `gh`, or when it cannot say, the address the task keeps still names it.
  if (pr === null && url !== null) {
    pr = {
      number: requestNumber(url),
      title: task.title,
      url,
      state: "open",
      checks: "checks not read",
      branch,
    }
  }
  looked.set(task.dir, { at: ctx.clock.now(), pr })
  return pr
}

/**
 * Push the approved commit and open its pull request with the drafted description, on the author's
 * approval. A branch that already has a pull request shows it instead.
 */
export async function createPullRequest(
  ctx: Ctx,
  task: Task,
  approved: ApprovedPush,
): Promise<Result<PullRequestView>> {
  const where = await whereToOpen(ctx, task)
  if (!where.ok) return where
  if ("existing" in where.data) return ok(where.data.existing)
  await ensureDraftDescription(ctx, task)
  const body = (await describePictured(ctx, task))?.body ?? (await describeChange(ctx, task))
  const opened = await pushAndOpen(ctx, task, body, where.data.branch, approved)
  if (!opened.ok) return opened
  if (opened.data !== null) await remember(ctx, task, opened.data)
  const pr = await pullRequestOf(ctx, task, true, where.data.branch)
  return pr === null
    ? bad("The pull request was created, but GitHub did not say where. Look for it on GitHub.")
    : ok(pr)
}

/**
 * Whether a click can open a pull request here: `gh` is there and the checkout is on the task's own
 * branch (the push sends its HEAD). A branch that already has a pull request gives that one.
 */
async function whereToOpen(
  ctx: Ctx,
  task: Task,
): Promise<Result<{ existing: PullRequestView } | { branch: string }>> {
  if (!ghInstalled(ctx)) return bad("gh is not installed here. Run the two commands shown.")
  looked.delete(task.dir)
  const branch = await currentBranch(ctx, task.repoRoot)
  const wrong = wrongBranch(task, branch)
  if (wrong !== null) return bad(`${wrong}. Check ${task.branch} out first.`)
  // A task with no branch of its own looks for the pull request of the branch this click pushes.
  const existing = await pullRequestOf(ctx, task, false, task.branch ?? branch ?? undefined)
  if (existing !== null) return ok({ existing })
  return branch === null
    ? bad("The checkout is on no branch; check one out first.")
    : ok({ branch })
}
