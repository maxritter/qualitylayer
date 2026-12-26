// A comment the person leaves on a passage of a planning document reaches the agent on the next
// command: every reply of a task's planning step (`next`, `plan draft`, `gate open`) carries
// the comments not handed over yet, open gate or not, and the agent applies and answers each
// before anything else.

import type { Ctx } from "../ctx.ts"
import { leadInstructions } from "../workflow/notice.ts"
import { type DocRole, folderDoc } from "./docs/names.ts"
import { type Comment, takeFresh } from "./gate/comments.ts"
import type { Task } from "./task/store.ts"

/** The planning documents a person comments on while a task is in this stage. */
const PLANNING_DOCS: Partial<Record<string, readonly DocRole[]>> = {
  plan: ["plan"],
}

/** What the agent does with a comment handed over in a reply, before anything else. */
export const FRESH_COMMENTS_THEN_DO =
  "**The person commented on a document.** Before anything else, apply each comment in " +
  "`comments` to its quoted passage (answer it instead when it is a question), then answer each " +
  'with `qualitylayer comments resolve <id> --answer "<what changed, in one line>"` (add `--changed` ' +
  "when you changed the document for it): the App shows your answer on their comment. When the Plan's gate is open and the Plan changed, open it again " +
  `with \`qualitylayer gate open plan\` once every comment is answered.`

/** The comments on this step's documents not handed over yet, now marked handed over. */
export async function takePlanningComments(ctx: Ctx, task: Task): Promise<Comment[]> {
  const roles = PLANNING_DOCS[task.stage]
  if (roles === undefined) return []
  return takeFresh(
    ctx,
    task,
    roles.map((role) => folderDoc(role)),
  )
}

/** The reply, with the comments the person left on this step's documents since the last one. */
export async function withTaskComments<T extends Record<string, unknown>>(
  ctx: Ctx,
  task: Task,
  payload: T,
): Promise<T> {
  const fresh = await takePlanningComments(ctx, task)
  if (fresh.length === 0) return payload
  const earlier = Array.isArray(payload.comments) ? (payload.comments as Comment[]) : []
  const comments = [...earlier, ...fresh]
  const instructions =
    typeof payload.instructions === "string"
      ? leadInstructions(payload.instructions, FRESH_COMMENTS_THEN_DO)
      : FRESH_COMMENTS_THEN_DO
  // Reserve these keys first: bounded tool output must reach the person's words before long errors.
  return Object.assign({ comments, instructions }, payload, { comments, instructions })
}
