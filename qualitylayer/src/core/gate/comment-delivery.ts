import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { PLANNING_DOC } from "../comment-handling.ts"
import type { Task } from "../task/store.ts"
import { agentActionable } from "../team/comments.ts"
import { type Comment, readComments, writeComments } from "./comment-types.ts"

function isRecoverablePlanningComment(c: Comment): boolean {
  return !c.immediate && c.build === undefined && c.source === undefined && PLANNING_DOC.test(c.doc)
}

function isWaitingToTake(c: Comment): boolean {
  if (!agentActionable(c, "resolve") || c.resolved !== undefined || c.answer !== undefined)
    return false
  if (c.round) return true
  if (c.stop) return false
  return c.delivered !== true || isRecoverablePlanningComment(c)
}

/**
 * Hand over fresh comments, plus unanswered decision and planning comments included in a reply.
 * Automatic delivery can be truncated before the words are read; an explicit take recovers them
 * until the agent answers or resolves the thread. Build and immediate answers remain one-shot.
 * `pickedAfter` is the task the build had just reported on.
 */
export async function take(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  pickedAfter?: string,
): Promise<Comment[]> {
  return ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, task)
    const fresh = current.filter(isWaitingToTake)
    const at = ctx.clock.now()
    const picked = (c: Comment): Comment => ({
      ...c,
      delivered: true,
      ...(c.pickedAt === undefined && (c.build !== undefined || c.immediate)
        ? { pickedAt: at, ...(pickedAfter !== undefined ? { pickedAfter } : {}) }
        : {}),
    })
    if (fresh.some((c) => !c.delivered || (c.build && c.pickedAt === undefined))) {
      await writeComments(
        ctx,
        task,
        current.map((c) => (isWaitingToTake(c) ? picked(c) : c)),
      )
    }
    return fresh.map(picked)
  })
}

/** The agent took these delivered comments up: the App shows them as picked up. */
export async function markPicked(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  ids: string[],
): Promise<void> {
  await ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, task)
    const at = ctx.clock.now()
    if (!current.some((c) => ids.includes(c.id) && c.pickedAt === undefined)) return
    await writeComments(
      ctx,
      task,
      current.map((c) =>
        ids.includes(c.id) && c.pickedAt === undefined ? { ...c, pickedAt: at } : c,
      ),
    )
  })
}

export async function delivered(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  doc?: string,
): Promise<Comment[]> {
  return (await readComments(ctx, task)).filter(
    (c) =>
      agentActionable(c, "resolve") && c.delivered === true && (doc === undefined || c.doc === doc),
  )
}
