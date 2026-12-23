// Frozen shared composition; no persistence here. Lane adapters can evolve without serve/api edits.
import { type Ctx, ok, type Result } from "../ctx.ts"
import type { InteractionSnapshot } from "../interaction/contracts.ts"
import { type TaskDetail, taskDetail } from "./api.ts"
import { docsCapabilities, docsRoute, docsSnapshot } from "./interaction-docs.ts"
import { shellCapabilities, shellRoute, shellSnapshot } from "./interaction-shell.ts"
import { stepsRoute } from "./interaction-steps.ts"
import { turnCapabilities, turnRoute, turnSnapshot } from "./interaction-turn.ts"

export async function interactionSnapshot(
  task: TaskDetail,
  ctx: Ctx,
): Promise<InteractionSnapshot> {
  const [turn, shell, docs] = await Promise.all([
    turnSnapshot(task, ctx),
    shellSnapshot(task, ctx),
    docsSnapshot(task, ctx),
  ])
  return {
    version: 1,
    taskId: task.id,
    capabilities: {
      ...turnCapabilities,
      ...shellCapabilities,
      ...docsCapabilities,
    },
    turn,
    shell,
    docs,
  }
}
export async function readInteraction(
  ctx: Ctx,
  id: string,
  read: () => Promise<Result<TaskDetail>> = () => taskDetail(ctx, id),
) {
  const task = await read()
  return task.ok ? ok({ interaction: await interactionSnapshot(task.data, ctx) }) : task
}
export async function interactionRoute(
  ctx: Ctx,
  id: string | null,
  path: string[],
  request: Request,
): Promise<Response | null> {
  for (const route of [turnRoute, shellRoute, docsRoute, stepsRoute]) {
    const response = await route(ctx, id, path, request)
    if (response !== null) return response
  }
  return null
}
