import { runCanvas, variationFile } from "../../core/artifact/canvas.ts"
import type { CanvasAddress } from "../../core/artifact/canvas-assignment-types.ts"
import {
  CANVAS_UNASSIGNED,
  canvasAuthority,
  canvasReferenceSession,
  canvasRun,
  recordCanvasPoint,
} from "../../core/artifact/canvas-authority.ts"
import type { CanvasDocument } from "../../core/artifact/canvas-types.ts"
import type { ArtifactHome } from "../../core/artifact/store.ts"
import { isReceived } from "../../core/share/received.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { asksForPlan, keepForPlan } from "./artifact-canvas-plan.ts"
import { referencePicture } from "./artifact-canvas-reference.ts"
import { shownCanvas } from "./artifact-canvas-words.ts"
import { type Operation, variationEdit, writeAuthorization } from "./artifact-canvas-write.ts"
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

/** A point names the frame the App was handed for Follow; whether the person's view follows stays theirs. */
function pointedAt(doc: CanvasDocument, point: Operation | undefined, theirs: boolean) {
  const frame = point && doc.frames.find(({ id }) => id === point.frame)
  if (!frame) return {}
  const element = typeof point.element === "string" ? { element: point.element } : {}
  return { pointed: { frame: frame.id, ...(theirs ? {} : { name: frame.name }), ...element } }
}

/** The canvas without its pictures and pages, and what the person's current message covers of it. */
async function canvasReply(
  ctx: Ctx,
  home: ArtifactHome,
  address: CanvasAddress,
  { doc, theirs }: { doc: CanvasDocument; theirs: boolean },
) {
  const request = canvasReferenceSession(ctx, address)
  const assigned = new Set(request?.targets.map(({ source }) => source))
  const covers = request && {
    edit: request.targets.map(({ frame, element }) => ({ frame, element })),
    fork: request.own ? "any view" : "the views above",
  }
  const shown = shownCanvas(doc, theirs)
  return {
    ...(covers ? { request: covers } : {}),
    ...shown,
    variations: await Promise.all(
      shown.variations.map(async ({ html, ...entry }) => {
        const file = assigned.has(entry.id)
          ? await variationFile(ctx, home, { id: entry.id, html })
          : undefined
        return { ...entry, ...(file ? { file } : {}) }
      }),
    ),
  }
}

type Opened = {
  home: ArtifactHome
  address: CanvasAddress
  name: string
  page: string | true | undefined
}

async function openCanvas(
  ctx: Ctx,
  at: Where,
  name: string,
  flags: ArtifactFlags,
): Promise<Result<Opened>> {
  const found = await locateArtifact(ctx, at, name, flags.project === true)
  if (!found.ok) return found
  const { home, entry } = found.data
  if (at.task && home.scope !== "task")
    return badArgs("Select a draft in this task, or open the project artifact separately.")
  const page = pageOf(entry, flags.page)
  if (!page.ok) return page
  const owner = at.task ? `${at.repo.id}~${at.task.slug}` : at.repo.id
  const address = { scope: home.scope, owner, file: page.data.file }
  return ok({ home, address, name: entry.name, page: flags.page })
}

/** The canvas after the operation, or as it is for a read and for the two kinds that only look. */
async function applyOperation(
  ctx: Ctx,
  { home, address }: Opened,
  operation: unknown,
  kind: unknown,
): Promise<Result<CanvasDocument>> {
  const write = operation !== undefined && kind !== "point" && kind !== "reference"
  if (!(await canvasAuthority(ctx, address, write)))
    return badArgs(write ? CANVAS_UNASSIGNED : CANVAS_ELSEWHERE)
  if (!write) return runCanvas(ctx, home, address.file)
  const authorize = canvasRun(ctx) ? writeAuthorization(ctx, address) : undefined
  return runCanvas(ctx, home, address.file, operation, authorize)
}

async function operateCanvas(ctx: Ctx, opened: Opened, operation: unknown) {
  const { home, address } = opened
  const object = operation && typeof operation === "object" ? (operation as Operation) : undefined
  const applied = await applyOperation(ctx, opened, operation, object?.kind)
  if (!applied.ok) return applied
  const doc = applied.data
  if (object?.kind === "reference") return referencePicture(ctx, address, doc, object)
  const point = object?.kind === "point" ? object : undefined
  if (point && !recordCanvasPoint(ctx, address, { doc, point }))
    return badArgs("Choose a current frame in this agent’s canvas and try again.")
  const edit =
    object?.kind === "fork" || object?.kind === "save"
      ? await variationEdit(ctx, opened, doc, object)
      : undefined
  const { scope, owner: id, file } = address
  const theirs = await isReceived(ctx, { scope, id, file })
  return ok({
    ...pointedAt(doc, point, theirs),
    ...edit,
    ...(await canvasReply(ctx, home, address, { doc, theirs })),
  })
}

export async function canvasCmd(
  ctx: Ctx,
  at: Where,
  name: string,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  const opened = await openCanvas(ctx, at, name, flags)
  if (!opened.ok) return opened
  const { home, address } = opened.data
  if (asksForPlan(flags))
    return (await canvasAuthority(ctx, address, false))
      ? keepForPlan(ctx, at, home, address, flags)
      : badArgs(CANVAS_ELSEWHERE)
  const read = await readOperation(ctx, at, flags)
  return read.ok ? operateCanvas(ctx, opened.data, read.data) : read
}
