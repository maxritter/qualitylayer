// The author's answer under a thread of the pull request, posted with the person's own `gh` or `bkt`.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { bitbucketPlace } from "./pr-address.ts"
import { bitbucketReply } from "./pr-bitbucket.ts"
import { readPullRequestRecord } from "./pr-record.ts"
import { run } from "./pull-request-run.ts"

const REPLY_MUTATION = `mutation($thread: ID!, $body: String!) {
  addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $thread, body: $body }) {
    comment { id }
  }
}`

/** Post the author's answer under a pull request thread; the id GitHub gave the comment, when it said. */
export async function replyToPullRequestThread(
  ctx: Ctx,
  task: Task,
  thread: string,
  body: string,
): Promise<Result<{ comment: string | null }>> {
  const { url = "" } = (await readPullRequestRecord(ctx, task)) ?? {}
  if (bitbucketPlace(url) !== null) {
    const failed = await bitbucketReply(ctx, task, url, { thread, body })
    return failed === null
      ? ok({ comment: null })
      : err({ code: "bad_args" as const, message: `The answer could not be posted: ${failed}` })
  }
  const posted = await run(ctx, task.repoRoot, [
    "gh",
    "api",
    "graphql",
    "-f",
    `query=${REPLY_MUTATION}`,
    "-f",
    `thread=${thread}`,
    "-f",
    `body=${body}`,
  ])
  if (posted === null || posted.code !== 0) {
    return err({
      code: "bad_args" as const,
      message: `gh could not post the answer: ${posted?.stderr.trim() || "gh is not installed"}`,
    })
  }
  try {
    const said = JSON.parse(posted.stdout) as {
      data?: { addPullRequestReviewThreadReply?: { comment?: { id?: unknown } } }
    }
    const id = said.data?.addPullRequestReviewThreadReply?.comment?.id
    return ok({ comment: typeof id === "string" ? id : null })
  } catch {
    return ok({ comment: null })
  }
}
