// STEPS owns this adapter and /interaction/steps/* (the person confirms a point).

import { confirmPoint } from "../core/interaction-steps/confirm.ts"
import type { Ctx } from "../ctx.ts"
import { locate } from "./api.ts"
import { type InteractionRoute, laneStub } from "./interaction-route.ts"

async function parseConfirmBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const text = await request.text()
    if (text.length > 12_000) return null
    const value: unknown = JSON.parse(text)
    if (!value || typeof value !== "object" || Array.isArray(value)) return null
    return value as Record<string, unknown>
  } catch {
    return null
  }
}

async function confirmStepRoute(ctx: Ctx, id: string, request: Request): Promise<Response> {
  const found = await locate(ctx, id)
  if (!found.ok) return Response.json(found, { status: 404 })
  const body = await parseConfirmBody(request)
  if (!body) {
    return Response.json(
      { ok: false, error: { code: "bad_args", message: "Expected a confirmation and note." } },
      { status: 400 },
    )
  }
  const result = await confirmPoint(ctx, found.data.task, body)
  return Response.json(result.ok ? { ok: true, ...result.data } : result, {
    status: result.ok ? 200 : 409,
  })
}

export const stepsRoute: InteractionRoute = async (ctx, id, path, request) => {
  if (path[0] !== "steps") return null
  if (path[1] === "confirm" && request.method === "POST" && id !== null)
    return confirmStepRoute(ctx, id, request)
  return laneStub("steps")
}
