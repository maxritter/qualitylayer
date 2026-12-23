import { readCanvasRequest } from "../core/artifact/canvas-assignment.ts"
import { canvasMessageHash, runOwnsCanvas } from "../core/artifact/canvas-authority.ts"
import { readRun, updateRun } from "../core/run/registry.ts"
import { type Ctx, err, ok } from "../ctx.ts"

/** Controller-only. Keep only the native input witness and expire it on the next native prompt. */
export function prepareCanvasDelivery(ctx: Ctx, id: string, input: unknown) {
  const data = input as { request?: unknown; words?: unknown; generation?: unknown } | null
  const request = readCanvasRequest(data?.request)
  const run = readRun(ctx.home, id)
  const invalid = () =>
    err({
      code: "bad_args",
      message: "The agent or canvas request changed. Keep your draft and select the target again.",
    })
  const words = typeof data?.words === "string" && data.words.trim() ? data.words : null
  if (!run || !request || data?.generation !== run.generation || !words) return invalid()
  const hash = canvasMessageHash(words)
  let prepared = false
  try {
    updateRun(ctx.home, id, run.generation, (current) => {
      if (
        current.status !== "running" ||
        !current.nativeSession ||
        !runOwnsCanvas(current, request)
      )
        return null
      prepared = true
      return {
        canvasPending: { request, hash, after: current.eventSequence ?? 0, at: ctx.clock.now() },
      }
    })
  } catch {
    return invalid()
  }
  return prepared ? ok({ prepared }) : invalid()
}
