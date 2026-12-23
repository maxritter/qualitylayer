import { join } from "node:path"
import type { CanvasAddress } from "../../core/artifact/canvas-assignment-types.ts"
import { canvasReferenceSession } from "../../core/artifact/canvas-authority.ts"
import type { CanvasDocument } from "../../core/artifact/canvas-types.ts"
import { sourceRevision } from "../../core/artifact/workspace.ts"
import { runDir } from "../../core/run/registry.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { badArgs } from "./artifact-shared.ts"

/** An attached image as a file the agent can open. */
export async function referencePicture(
  ctx: Ctx,
  address: CanvasAddress,
  doc: CanvasDocument,
  reference: Record<string, unknown>,
): Promise<Result<unknown>> {
  const grant = canvasReferenceSession(ctx, address)
  const frame = doc.frames.find(({ id }) => id === reference.frame)
  const current = grant?.layoutRevision === doc.revision && reference.expected === doc.revision
  const attached = grant?.references?.some((each) => each.frame === reference.frame)
  const held = current && attached ? frame?.image : undefined
  if (!grant || !held || held.length > 2_000_000)
    return badArgs("Attach the current Canvas image as a reference and resend the request.")
  const image = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(held)
  if (!image?.[1] || !image[2]) return badArgs("This Canvas reference has no supported image.")
  const { writePicture } = await import("../../server/render.ts")
  const path = join(
    runDir(ctx.home, grant.runId),
    `reference-${sourceRevision(held)}.${image[1].slice(6)}`,
  )
  await writePicture(path, Buffer.from(image[2], "base64"))
  return ok({ frame: reference.frame, path, mimeType: image[1] })
}
