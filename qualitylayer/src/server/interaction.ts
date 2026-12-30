// What `/api/tasks/<id>/interaction` and its lanes answer: the turn, the shell's status and the documents.
import { type Ctx, ok, type Result } from "../ctx.ts"
import { type TaskDetail, taskDetail } from "./api.ts"
import { docsRoute } from "./interaction-docs.ts"
import { shellRoute } from "./interaction-shell.ts"
import { turnRoute, turnSnapshot } from "./interaction-turn.ts"

export async function readInteraction(
  ctx: Ctx,
  id: string,
  read: () => Promise<Result<TaskDetail>> = () => taskDetail(ctx, id),
) {
  const task = await read()
  return task.ok ? ok({ turn: await turnSnapshot(task.data, ctx) }) : task
}
export async function interactionRoute(
  ctx: Ctx,
  id: string | null,
  path: string[],
  request: Request,
): Promise<Response | null> {
  for (const route of [turnRoute, shellRoute, docsRoute]) {
    const response = await route(ctx, id, path, request)
    if (response !== null) return response
  }
  return null
}
