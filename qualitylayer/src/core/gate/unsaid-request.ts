// "Request changes" picked in the agent's dialog without a word: what to change comes in the person's next
// message, and until then the task waits for them.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { openFeedback } from "./comment-round.ts"
import { type Comment, readComments, writeComments } from "./comment-types.ts"
import { readGate } from "./gate-types.ts"

/** What stands for the request until they say it. */
export const UNSAID_REQUEST =
  'The user chose Request changes without saying what to change: ask them, record it with `qualitylayer gate decide changes "<their words>"`, then revise.'

const unsaid = (c: Comment): boolean => c.remark === UNSAID_REQUEST && openFeedback(c)

/** Whether the person asked for changes and has not said which; a review opened since is past that. */
export const requestUnsaid = async (ctx: Ctx, task: Task): Promise<boolean> =>
  (await readGate(ctx, task))?.decision === "changes" &&
  (await readComments(ctx, task)).some(unsaid)

/** Their words take the place of the open request. */
export async function sayRequest(ctx: Ctx, task: Task, text: string): Promise<void> {
  await ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    const said = (await readComments(ctx, task)).map((c) =>
      unsaid(c) ? { ...c, remark: text } : c,
    )
    await writeComments(ctx, task, said)
  })
}
