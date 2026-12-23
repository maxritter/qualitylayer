import type { CanvasRequest } from "../../core/artifact/canvas-assignment-types.ts"
import { callRunApi } from "../runs-api-calls.ts"

export async function prepareCanvasMessage(
  request: CanvasRequest | undefined,
  words: string,
  run: { id: string; generation: number },
) {
  if (!request || (!request.targets.length && !request.references?.length)) return
  await callRunApi(fetch, `/api/agent-runs/${encodeURIComponent(run.id)}/canvas-request`, {
    request,
    words,
    generation: run.generation,
  })
}
