// Pull request thread synchronization and import helpers for review triage.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { type PrComment, type PrThread, pullRequestThreads } from "../ship/pr-threads.ts"
import type { Task } from "../task/store.ts"
import { type ReviewAnchor, type ReviewThread, readReview, sayInReview } from "./threads.ts"

export const PR_PREFIX = "pr:"

export function prAnchor(pr: PrThread): ReviewAnchor {
  const quote = (pr.comments[0]?.text ?? "").slice(0, 300)
  return {
    kind: "pr",
    // A comment on the whole request, as Bitbucket has them, stands on no file.
    id: pr.path || "the pull request",
    ...(pr.line !== null ? { line: pr.line } : {}),
    ...(quote !== "" ? { quote } : {}),
  }
}

/** The thread already holds this comment: by its id, or, for one kept without an id, by its words. */
function holds(thread: ReviewThread, comment: PrComment): boolean {
  return thread.messages.some((m) =>
    m.ref !== undefined ? m.ref === comment.id : m.text === comment.text,
  )
}

/**
 * A pull request thread the review already holds may have heard more since: the replies it does not
 * hold yet are added to it, and a thread settled or resolved here is open for triage again.
 */
export async function takeInNewReplies(ctx: Ctx, task: Task, remote: PrThread[]): Promise<void> {
  const state = await readReview(ctx, task)
  for (const pr of remote) {
    const local = state.threads.find((t) => t.id === `${PR_PREFIX}${pr.id}`)
    if (local === undefined) continue
    const fresh = pr.comments.filter((c) => !holds(local, c))
    for (const comment of fresh) {
      await sayInReview(
        ctx,
        task,
        { t: "reply", thread: local.id, text: comment.text, ref: comment.id },
        { by: comment.by, src: "pr" },
      )
    }
    const last = fresh.at(-1)
    if (last !== undefined && local.state === "resolved") {
      await sayInReview(ctx, task, { t: "reopen", thread: local.id }, { by: last.by, src: "pr" })
    }
  }
}

/** Copy a pull request thread into the review log as its own, so a decision has a thread to sit in. */
export async function bringInPullRequestThread(
  ctx: Ctx,
  task: Task,
  node: string,
): Promise<Result<null>> {
  const pr = (await pullRequestThreads(ctx, task)).find((t) => t.id === node)
  if (pr === undefined) {
    return err({ code: "bad_args", message: `the pull request has no open thread "${node}"` })
  }
  const [first, ...rest] = pr.comments
  const by = first?.by ?? "someone"
  const opened = await sayInReview(
    ctx,
    task,
    {
      t: "thread",
      thread: `${PR_PREFIX}${node}`,
      anchor: prAnchor(pr),
      text: first?.text || "(no words)",
      ...(first !== undefined ? { ref: first.id } : {}),
    },
    { by, src: "pr" },
  )
  if (!opened.ok) return opened
  for (const comment of rest) {
    await sayInReview(
      ctx,
      task,
      { t: "reply", thread: `${PR_PREFIX}${node}`, text: comment.text, ref: comment.id },
      { by: comment.by, src: "pr" },
    )
  }
  return ok(null)
}
