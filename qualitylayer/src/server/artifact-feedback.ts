import { startAnswering } from "../core/review/answers.ts"
import { stopOfFile } from "../core/stop/stops.ts"
import { isArchived } from "../core/task/archive.ts"
import type { Ctx } from "../ctx.ts"
import type { CommentThread } from "../interaction/contracts.ts"
import { locate } from "./api.ts"
import { failFeedback, reviewCommentsRoute } from "./artifact-review-comments.ts"
import { locateArtifact } from "./artifacts.ts"

export type ArtifactFeedbackAddress = { scope: "task" | "project"; id: string; file: string }

type TaskReview = { ctx: Ctx; id: string; file: string; request: Request }

async function taskReview(
  { ctx, id, file, request }: TaskReview,
  home: Parameters<typeof reviewCommentsRoute>[1],
) {
  const task = await locate(ctx, id)
  if (!task.ok) return failFeedback(task.error.message, 404)
  const { task: owner } = task.data
  if ((await isArchived(ctx, owner)) || ["shipped", "abandoned"].includes(owner.stage))
    return failFeedback("Restore or reopen this task before changing its artifact feedback.")
  if (await stopOfFile(ctx, owner, file)) return failFeedback("Leave a comment on the step page.")
  const answer = await reviewCommentsRoute(ctx, home, file, request)
  if (answer.ok) {
    const { thread } = (await answer.clone().json()) as { thread?: CommentThread }
    if (
      thread?.state === "open" &&
      thread.comments.some((comment) => !comment.delivered && comment.answer === undefined)
    )
      await startAnswering(ctx, owner).catch(() => {})
  }
  return answer
}

/** App routing checks origin and authorship before this adapter. */
export async function artifactFeedbackRoute(
  ctx: Ctx,
  { scope, id, file }: ArtifactFeedbackAddress,
  request: Request,
) {
  const found = await locateArtifact(ctx, scope, id, file)
  if (!found.ok) return failFeedback(found.error.message, 404)
  const home = found.data.home
  return scope === "task" && request.method === "POST"
    ? taskReview({ ctx, id, file, request }, home)
    : reviewCommentsRoute(ctx, home, file, request)
}
