// A write to the canvas from an agent's session: held to the person's request, then the next step named.

import { type CanvasAuthorization, variationFile } from "../../core/artifact/canvas.ts"
import {
  advanceCanvasAssignment,
  canvasSourceRevision,
  checkCanvasOperation,
} from "../../core/artifact/canvas-assignment.ts"
import type {
  CanvasAddress,
  CanvasAssignment,
} from "../../core/artifact/canvas-assignment-types.ts"
import { canvasWriteSession, recordCanvasPoint } from "../../core/artifact/canvas-authority.ts"
import { checkCanvasNote } from "../../core/artifact/canvas-note.ts"
import type { CanvasDocument } from "../../core/artifact/canvas-types.ts"
import type { ArtifactHome } from "../../core/artifact/store.ts"
import { updateRun } from "../../core/run/registry.ts"
import type { Ctx } from "../../ctx.ts"

export type Operation = Record<string, unknown>

/** After a fork or a save: the variation's own file, and the operation that takes the next edit in. */
export async function variationEdit(
  ctx: Ctx,
  { home, name, page }: { home: ArtifactHome; name: string; page: string | true | undefined },
  doc: CanvasDocument,
  op: Operation,
) {
  const frame =
    op.kind === "fork" ? doc.frames.at(-1) : doc.frames.find(({ id }) => id === op.frame)
  const variation = doc.variations.find(({ id }) => id === frame?.source)
  const file = await variationFile(ctx, home, variation)
  if (!frame || !variation || !file) return undefined
  const on = `${name}${typeof page === "string" ? ` --page ${page}` : ""}`
  const save = {
    kind: "save",
    frame: frame.id,
    expected: doc.revision,
    sourceRevision: variation.revision,
  }
  return {
    edit: { frame: frame.id, file, save },
    message: `${op.kind === "fork" ? "The variation is on the canvas beside the original, still the same design. Restyle" : "The variation shows your edit on the canvas. To go on, edit"} its own page ${file} like any draft, then run artifact canvas ${on} --operation '${JSON.stringify(save)}'. Look at it with artifact shot ${on} --frame ${frame.id}. The original and the other views stay as they are.`,
  }
}

/** A fork carries the request's only image reference by itself, and no image the request does not name. */
function settleReference(grant: CanvasAssignment, op: Operation) {
  if (op.kind !== "fork") return
  if (op.reference === undefined && grant.references?.length === 1)
    op.reference = grant.references[0]?.frame
  if (op.reference !== undefined && !grant.references?.some(({ frame }) => frame === op.reference))
    throw Error("Include this reference in the request and resend it before forking.")
}

/** Holds a write to the person's request, then moves the request on to what the write made. */
export const writeAuthorization =
  (ctx: Ctx, address: CanvasAddress): CanvasAuthorization =>
  async ({ canvas, operation: op }) => {
    const { run, grant } = canvasWriteSession(ctx, address, canvas)
    settleReference(grant, op)
    const check = op.kind === "note" ? checkCanvasNote : checkCanvasOperation
    check(grant, canvas, op)
    const before = { ...canvas, frames: canvas.frames.slice() }
    return (saved) => {
      const next = { ...advanceCanvasAssignment(grant, before, saved, op), at: ctx.clock.now() }
      const minted = next.targets.find(
        (target) => !grant.targets.some(({ frame }) => frame === target.frame),
      )
      const touched = saved.frames.find(({ id }) => id === (minted?.frame ?? op.frame))
      const point = touched && {
        frame: touched.id,
        sourceRevision: canvasSourceRevision(saved, touched.source),
        element: op.element,
      }
      if (point && recordCanvasPoint(ctx, address, { doc: saved, point, write: { grant, next } }))
        return
      updateRun(ctx.home, run.id, run.generation, (current) =>
        current.canvasAssignment?.sequence === grant.sequence ? { canvasAssignment: next } : null,
      )
    }
  }
