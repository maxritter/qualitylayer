// A review-only task's records: what it checks (written at its start), the fresh reviewer it starts, the
// review the agent saves, and the comment posted on the person's word. The App reads the same files.
// The start and record files live in review-only-store.ts, the reviewer in review-only-reviewer.ts and
// the saved JSON's checks in review-only-input.ts; this module saves and posts the review.

import { join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { exec, str } from "../integrations/approval-store.ts"
import { appendEvent, readEvents, type Task } from "../task/store.ts"
import { REVIEW_FILE, type ReviewOnlyRecord, type ReviewStart } from "./review-only.ts"
import { readReviewInput } from "./review-only-input.ts"
import {
  bad,
  currentReview,
  noStart,
  notOpen,
  readReviewRecord,
  readReviewStart,
  reviewLock,
  writeReviewRecord,
} from "./review-only-store.ts"
import { reviewMarkdown } from "./review-only-text.ts"

export {
  reviewerUnavailable,
  saveReviewerReport,
  startReviewer,
} from "./review-only-reviewer.ts"
export { readReviewRecord, readReviewStart } from "./review-only-store.ts"

function tookWords(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

/** Whether a fresh reviewer ruled: the latest word on the reviewer stands, so a report recorded after an unavailable reviewer counts. */
async function reviewerRuled(ctx: Ctx, task: Task): Promise<boolean | null> {
  const last = (await readEvents(ctx, task))
    .filter((e) => e.event === "review_reviewer_done" || e.event === "review_reviewer_unavailable")
    .at(-1)
  return last === undefined ? null : last.event === "review_reviewer_done"
}

function savedInstructions(start: ReviewStart): string {
  return [
    "Tell the person what holds and what was found, in a few lines, and stop.",
    start.source.kind === "pull-request"
      ? "Post the drafted comment only when they ask: qualitylayer review post."
      : "",
    start.mine
      ? "When they ask to fix what fails, fix it test first in the working tree. Leave the changes uncommitted, push nothing and save the review again."
      : "Fix nothing in someone else's change.",
  ]
    .filter((line) => line !== "")
    .join(" ")
}

/** Saves the review: the record the App reads and the readable file beside it. */
export async function saveReview(ctx: Ctx, task: Task, raw: string): Promise<Result<unknown>> {
  return ctx.fs.withLock(reviewLock(task), async () => {
    const current = await currentReview(ctx, task)
    if (!current) return notOpen(ctx, task)
    const start = await readReviewStart(ctx, current)
    if (!start) return noStart()
    const input = readReviewInput(raw, start.source.kind === "pull-request")
    if (!input.ok) return input
    const independent = await reviewerRuled(ctx, current)
    if (independent === null)
      return bad(
        'No fresh reviewer has ruled on the points yet. Run qualitylayer review independent --points <file>, start its reviewer as a separate agent and record its report with --done; or, when none can start, record that with qualitylayer review independent --unavailable --why "<reason>".',
      )
    const { comment, ...found } = input.data
    const record: ReviewOnlyRecord = {
      ...start,
      ...found,
      took: tookWords(ctx.clock.now() - current.created),
      comment: comment === null ? null : { text: comment, posted: null },
      independent,
    }
    await writeReviewRecord(ctx, current, record)
    await ctx.fs.atomicWrite(join(current.dir, REVIEW_FILE), reviewMarkdown(current.title, record))
    const failing = record.points.filter((p) => p.state === "fails").length
    await appendEvent(ctx, current, {
      event: "review_saved",
      failing,
      findings: record.findings.length,
    })
    const held = record.points.length - failing
    return ok({
      file: join(current.dir, REVIEW_FILE),
      summary: `${held} of ${record.points.length} points hold; ${record.findings.length} finding${record.findings.length === 1 ? "" : "s"}.`,
      instructions: savedInstructions(start),
    })
  })
}

/** Posts the drafted comment on the pull request, as the person, with their own gh. Their call only. */
export async function postReviewComment(ctx: Ctx, task: Task): Promise<Result<{ url: string }>> {
  return ctx.fs.withLock(reviewLock(task), async () => {
    const current = await currentReview(ctx, task)
    if (!current) return notOpen(ctx, task)
    const record = await readReviewRecord(ctx, current)
    if (record === null) return bad("Nothing to post yet: save the review first")
    if (record.source.kind !== "pull-request" || record.comment === null)
      return bad("A branch review has no pull request to comment on")
    if (record.comment.posted !== null) return ok({ url: record.comment.posted, already: true })
    const posted = await postWithGh(ctx, current, record.source.url, record.comment.text)
    if (!posted.ok) return posted
    const url = posted.data
    const next: ReviewOnlyRecord = { ...record, comment: { ...record.comment, posted: url } }
    await writeReviewRecord(ctx, current, next)
    await appendEvent(ctx, current, { event: "review_comment_posted", url })
    return ok({ url })
  })
}

/** Runs `gh pr comment` with the comment as a body file; the reply is the posted comment's URL. */
async function postWithGh(
  ctx: Ctx,
  task: Task,
  prUrl: string,
  text: string,
): Promise<Result<string>> {
  const body = join(task.runtimeDir, "review-comment.md")
  await ctx.fs.atomicWrite(body, text)
  const posted = await exec(ctx, task.repoRoot, ["gh", "pr", "comment", prUrl, "--body-file", body])
  if (posted === null) return bad("Posting needs the GitHub CLI (gh), signed in")
  if (posted.code !== 0)
    return bad(
      `gh could not post the comment: ${str(posted.stderr).trim().slice(0, 300) || "no answer"}`,
    )
  return ok(str(posted.stdout).trim().split("\n").at(-1) ?? prUrl)
}
