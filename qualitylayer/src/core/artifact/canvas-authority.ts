import { createHash } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import { fromLead, managed, ownSession } from "../run/bind.ts"
import type { RunEvent, RunRecord } from "../run/contracts.ts"
import { updateRun } from "../run/registry.ts"
import { runAbove } from "../run/session-caller.ts"
import { sessionKey } from "../task/binding.ts"
import { observedTarget } from "../task/bound-target.ts"
import { pastedWords } from "./agent-request.ts"
import { currentAssignment, sameCanvas, targetIsCurrent } from "./canvas-assignment.ts"
import type {
  CanvasAddress,
  CanvasAssignment,
  CanvasPending,
  CanvasTarget,
} from "./canvas-assignment-types.ts"
import { activeCanvasAssignment, runOwnsCanvas } from "./canvas-grant.ts"
import type { CanvasDocument } from "./canvas-types.ts"

export type { CanvasRequest } from "./canvas-assignment-types.ts"
export { canEditCanvas, runOwnsCanvas } from "./canvas-grant.ts"

/** What an agent without the request is told: who can do this, and that a copy is not the answer. */
export const CANVAS_UNASSIGNED =
  "Nothing was changed: this session holds no request for this canvas. Only the artifact's own agent, working on the person's current message in the App, edits it. Ask the person to open the artifact, choose Variations, select the view and send the request there. Do not make a second draft instead."

const IN_FLIGHT = 90 * 1000
export const canvasMessageHash = (words: string) =>
  createHash("sha256").update(words.replace(/\r\n/g, "\n").trim()).digest("hex")

/** Claude Code hands its hook a long message typed into its terminal inside a paste mark of its own. */
function isPreparedMessage(words: string, hash: string) {
  if (canvasMessageHash(words) === hash) return true
  const pasted = pastedWords(words)
  return pasted !== null && canvasMessageHash(pasted) === hash
}

/** A message the person sent that the agent took in, not one it refused or was stopped on. */
const isAcceptedPrompt = (event: RunEvent) =>
  event.event === "UserPromptSubmit" && event.accepted !== false && !event.interrupted

/** The prompt follows the App's own send closely enough to be it. */
const followsSend = (pending: CanvasPending, event: RunEvent, at: number) =>
  pending.after < event.sequence && pending.at <= at && at - pending.at < IN_FLIGHT

/** The request the App sent with these words, for a canvas this run owns. */
function sentRequest(run: RunRecord, event: RunEvent, words: unknown, at: number) {
  const pending = run.canvasPending
  if (!pending || typeof words !== "string" || !followsSend(pending, event, at)) return undefined
  return isPreparedMessage(words, pending.hash) && runOwnsCanvas(run, pending.request)
    ? pending.request
    : undefined
}

export function canvasPromptPatch(
  run: RunRecord,
  event: RunEvent,
  words: unknown,
  direct: boolean,
) {
  if (!direct || !event.lead || !isAcceptedPrompt(event)) return {}
  const at = Date.parse(event.at)
  const request = sentRequest(run, event, words, at)
  const turn = {
    generation: event.generation,
    session: event.nativeSession,
    sequence: event.sequence,
    at,
  }
  const canvasAssignment: CanvasAssignment | undefined =
    request && (request.targets.length || request.references?.length)
      ? { ...request, ...turn }
      : ownAssignment(run, turn)
  return { canvasPending: undefined, canvasAssignment }
}

/**
 * The person's words to an artifact's own agent, with nothing selected on the canvas ("make a variation
 * with tabs", then "make the tabs blue"): it may add variations and go on with the ones it made here.
 */
function ownAssignment(
  run: RunRecord,
  turn: Pick<CanvasAssignment, "generation" | "session" | "sequence" | "at">,
): CanvasAssignment | undefined {
  const address = run.artifactBinding?.address
  if (!address) return undefined
  const target = { scope: address.scope, owner: address.id, file: address.file }
  const last = run.canvasAssignment
  const same =
    last &&
    last.session === turn.session &&
    last.generation === turn.generation &&
    sameCanvas(last, target)
  return {
    ...target,
    ...turn,
    own: true,
    layoutRevision: "0",
    targets: same ? last.targets.filter(({ source }) => source !== "original") : [],
  }
}

/** An assignment that may write: something to edit, or the artifact's own agent adding a variation. */
const mayWrite = (grant: CanvasAssignment | undefined) =>
  grant !== undefined && (grant.own === true || grant.targets.length > 0)

/** The App session this command belongs to: a session that drops its run id stays in its run. */
export const canvasRun = (ctx: Ctx): RunRecord | null => managed(ctx) ?? runAbove(ctx)

function managedCanvas(ctx: Ctx, target: CanvasAddress) {
  const run = canvasRun(ctx)
  if (
    run?.status !== "running" ||
    !run.nativeSession ||
    !fromLead(ctx, run, process.pid) ||
    !runOwnsCanvas(run, target)
  )
    return null
  const own = ownSession(ctx, run)
  return own && own !== run.nativeSession ? null : run
}

export function canvasWriteSession(ctx: Ctx, target: CanvasAddress, doc: CanvasDocument) {
  const run = managedCanvas(ctx, target)
  const grant = run && activeCanvasAssignment(run, target, ctx.clock.now())
  if (!run || !grant || !mayWrite(grant)) throw Error(CANVAS_UNASSIGNED)
  return { run, grant: currentAssignment(grant, doc) }
}

type PointedAt = {
  doc: CanvasDocument
  point: Record<string, unknown>
  /** The assignment the write was made under, and what it becomes; absent when the agent only points. */
  write?: { grant: CanvasAssignment; next: CanvasAssignment }
}

/** The view a point names, when the canvas still shows it as the agent read it. */
function pointedTarget(doc: CanvasDocument, point: Record<string, unknown>): CanvasTarget | null {
  const { frame, sourceRevision, element } = point
  const source = doc.frames.find(({ id }) => id === frame)?.source
  if (!source || typeof frame !== "string" || typeof sourceRevision !== "string") return null
  if (element !== undefined && typeof element !== "string") return null
  const target = { frame, source, sourceRevision, element }
  return targetIsCurrent(doc, target) ? target : null
}

const coversPoint = (item: CanvasTarget, pointed: CanvasTarget) =>
  item.frame === pointed.frame &&
  item.sourceRevision === pointed.sourceRevision &&
  (!item.element || item.element === pointed.element)

export function recordCanvasPoint(
  ctx: Ctx,
  target: CanvasAddress,
  { doc, point, write }: PointedAt,
): boolean {
  const run = managedCanvas(ctx, target)
  const pointed = pointedTarget(doc, point)
  if (!run || !pointed) return false
  let recorded = false
  updateRun(ctx.home, run.id, run.generation, (current) => {
    if (
      current.nativeSession !== run.nativeSession ||
      (write && current.canvasAssignment?.sequence !== write.grant.sequence)
    )
      return null
    const at = ctx.clock.now()
    const active = activeCanvasAssignment(current, target, at)
    const assigned = active?.targets.some((item) => coversPoint(item, pointed))
    const refreshed = write?.next ?? (assigned && active ? { ...active, at } : undefined)
    recorded = true
    return {
      ...(refreshed ? { canvasAssignment: refreshed } : {}),
      canvasPoint: {
        ...target,
        generation: run.generation,
        at,
        sequence: (current.canvasPoint?.sequence ?? 0) + 1,
        frame: pointed.frame,
        sourceRevision: pointed.sourceRevision,
        ...(pointed.element ? { element: pointed.element } : {}),
      },
    }
  })
  return recorded
}

export function canvasReferenceSession(ctx: Ctx, target: CanvasAddress) {
  const run = managedCanvas(ctx, target)
  const grant = run && activeCanvasAssignment(run, target, ctx.clock.now())
  return grant ? { ...grant, runId: run.id } : undefined
}

/**
 * A caller cannot turn a project root, a copied run id, or a stale prompt into an editing session. An
 * agent in the person's own terminal has no run: their words in that chat are the request, as for the
 * artifact's files, and a session bound to a task keeps to that task.
 */
export async function canvasAuthority(ctx: Ctx, target: CanvasAddress, write: boolean) {
  if (ctx.env.get("QUALITYLAYER_RUN") || runAbove(ctx)) {
    const run = managedCanvas(ctx, target)
    return Boolean(
      run && (!write || mayWrite(activeCanvasAssignment(run, target, ctx.clock.now()))),
    )
  }
  const key = sessionKey(ctx.env)
  const current = key ? await observedTarget(ctx, key) : undefined
  if (current?.kind === "blocked") return false
  return (
    current?.kind !== "bound" ||
    (target.scope === "task" && target.owner === `${current.repo.id}~${current.slug}`)
  )
}
