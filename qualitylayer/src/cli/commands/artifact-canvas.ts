import { join } from "node:path"
import { type CanvasAuthorization, runCanvas, variationFile } from "../../core/artifact/canvas.ts"
import {
  advanceCanvasAssignment,
  canvasSourceRevision,
  checkCanvasOperation,
} from "../../core/artifact/canvas-assignment.ts"
import type {
  CanvasAddress,
  CanvasAssignment,
} from "../../core/artifact/canvas-assignment-types.ts"
import {
  CANVAS_UNASSIGNED,
  canvasAuthority,
  canvasReferenceSession,
  canvasWriteSession,
  recordCanvasPoint,
} from "../../core/artifact/canvas-authority.ts"
import type { CanvasDocument } from "../../core/artifact/canvas-types.ts"
import type { ArtifactHome } from "../../core/artifact/store.ts"
import { sourceRevision } from "../../core/artifact/workspace.ts"
import { runDir, updateRun } from "../../core/run/registry.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import {
  type ArtifactFlags,
  badArgs,
  closedTask,
  locateArtifact,
  pageOf,
  type Where,
} from "./artifact-shared.ts"

const CANVAS_ELSEWHERE =
  "This canvas belongs to another agent's session. Work on the artifact this session was opened for."

/** After a fork or a save: the variation's own file, and the operation that takes the next edit in. */
async function variationEdit(
  ctx: Ctx,
  { home, name, page }: { home: ArtifactHome; name: string; page: string | true | undefined },
  doc: CanvasDocument,
  op: Record<string, unknown>,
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

type Operation = Record<string, unknown>

/** The one JSON operation the command was given; undefined for a read. */
async function readOperation(ctx: Ctx, at: Where, flags: ArtifactFlags): Promise<Result<unknown>> {
  if (flags.operation === undefined) return ok(undefined)
  if (at.task && (await closedTask(ctx, at.task)))
    return badArgs("This task is closed. Make a separate draft to edit it.")
  if (typeof flags.operation !== "string" || flags.operation.length > 64000)
    return badArgs("Provide one JSON canvas operation.")
  try {
    return ok(JSON.parse(flags.operation) as unknown)
  } catch {
    return badArgs("Use a JSON object with the revision from artifact canvas.")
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
const writeAuthorization =
  (ctx: Ctx, address: CanvasAddress): CanvasAuthorization =>
  async ({ canvas, operation: op }) => {
    const { run, grant } = canvasWriteSession(ctx, address, canvas)
    settleReference(grant, op)
    checkCanvasOperation(grant, canvas, op)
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
      if (point && recordCanvasPoint(ctx, address, saved, point, grant, next)) return
      updateRun(ctx.home, run.id, run.generation, (current) =>
        current.canvasAssignment?.sequence === grant.sequence ? { canvasAssignment: next } : null,
      )
    }
  }

/** An attached image as a file the agent can open. */
async function referencePicture(
  ctx: Ctx,
  address: CanvasAddress,
  doc: CanvasDocument,
  reference: Operation,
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

/** A point names the frame the App was handed for Follow; whether the person's view follows stays theirs. */
function pointedAt(doc: CanvasDocument, point: Operation | undefined) {
  const frame = point && doc.frames.find(({ id }) => id === point.frame)
  if (!frame) return {}
  const element = typeof point.element === "string" ? { element: point.element } : {}
  return { pointed: { frame: frame.id, name: frame.name, ...element } }
}

/** The canvas without its pictures and pages, and what the person's current message covers of it. */
async function canvasReply(
  ctx: Ctx,
  home: ArtifactHome,
  address: CanvasAddress,
  doc: CanvasDocument,
) {
  const request = canvasReferenceSession(ctx, address)
  const assigned = new Set(request?.targets.map(({ source }) => source))
  const covers = request && {
    edit: request.targets.map(({ frame, element }) => ({ frame, element })),
    fork: request.own ? "any view" : "the views above",
  }
  return {
    ...(covers ? { request: covers } : {}),
    ...doc,
    frames: doc.frames.map(({ image: _image, ...frame }) => frame),
    variations: await Promise.all(
      doc.variations.map(async ({ html, ...entry }) => {
        const file = assigned.has(entry.id)
          ? await variationFile(ctx, home, { id: entry.id, html })
          : undefined
        return { ...entry, ...(file ? { file } : {}) }
      }),
    ),
  }
}

export async function canvasCmd(
  ctx: Ctx,
  at: Where,
  name: string,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  const found = await locateArtifact(ctx, at, name, flags.project === true)
  if (!found.ok) return found
  const { home, entry } = found.data
  if (at.task && home.scope !== "task")
    return badArgs("Select a draft in this task, or open the project artifact separately.")
  const page = pageOf(entry, flags.page)
  if (!page.ok) return page
  const read = await readOperation(ctx, at, flags)
  if (!read.ok) return read
  const operation = read.data
  const owner = at.task ? `${at.repo.id}~${at.task.slug}` : at.repo.id
  const address = { scope: home.scope, owner, file: page.data.file }
  const object = operation && typeof operation === "object" ? (operation as Operation) : undefined
  const looks = object?.kind === "point" || object?.kind === "reference"
  const write = operation !== undefined && !looks
  if (!(await canvasAuthority(ctx, address, write)))
    return badArgs(write ? CANVAS_UNASSIGNED : CANVAS_ELSEWHERE)
  const response = await runCanvas(
    ctx,
    home,
    page.data.file,
    write ? operation : undefined,
    write ? writeAuthorization(ctx, address) : undefined,
  )
  if (!response.ok) return response
  const doc = response.data
  if (object?.kind === "reference") return referencePicture(ctx, address, doc, object)
  const point = object?.kind === "point" ? object : undefined
  if (point && !recordCanvasPoint(ctx, address, doc, point))
    return badArgs("Choose a current frame in this agent’s canvas and try again.")
  const edit =
    object?.kind === "fork" || object?.kind === "save"
      ? await variationEdit(ctx, { home, name: entry.name, page: flags.page }, doc, object)
      : undefined
  return ok({
    ...pointedAt(doc, point),
    ...edit,
    ...(await canvasReply(ctx, home, address, doc)),
  })
}
