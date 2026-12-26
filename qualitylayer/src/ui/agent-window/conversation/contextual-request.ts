// The context a person marks for a message: where it goes, what was marked, and the checks before it is sent.

import { readCanvasRequest } from "../../../core/artifact/canvas-assignment.ts"
import type { CanvasRequest } from "../../../core/artifact/canvas-assignment-types.ts"

export type ContextDraftTarget = { endpointScope: string; project: string } & (
  | { kind: "task"; task: string }
  | { kind: "artifact"; scope: "project" | "task"; id: string; file: string }
  | { kind: "factory"; checkout: string; factory: string }
)

export type LocalAttachmentRef = { path: string; label?: string }

export type ContextualRequest = {
  canvas?: CanvasRequest
  target: ContextDraftTarget
  title: string
  /** A task draft keeps artifact identity while its delivery target remains the task's session. */
  artifact?: { scope: "task" | "project"; id: string; file: string; title: string }
  page: string
  revision: string
  section?: string
  /** Where the person marked, in plain words ("Plan › Summary"); the sent message's chip shows it. */
  place?: string
  /** What was marked: a passage, an artifact spot or region, or code lines. */
  mark?: "passage" | "artifact" | "code"
  /** Code lines marked in Review, "10" or "10–14". */
  lines?: string
  spot?: { x: number; y: number }
  /** An area dragged on an artifact page, in page pixels. */
  region?: { x: number; y: number; width: number; height: number }
  quote: string
  passage?: { before: string; after: string }
  attachments?: readonly LocalAttachmentRef[]
  /** Several places marked on an artifact page together, in the order the person chose them. */
  places?: readonly ArtifactPlace[]
}

/** One place on an artifact page: its path in words, where it is in page pixels, what it shows. */
export type ArtifactPlace = {
  place: string
  x: number
  y: number
  width?: number
  height?: number
  selector?: string
  quote: string
}

export const value = (text: string) => JSON.stringify(text)

export function contextTargetKey(target: ContextDraftTarget): string {
  const endpoint = new URL(target.endpointScope)
  if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.origin !== target.endpointScope)
    throw new Error("The request needs its exact API endpoint origin.")
  const own =
    target.kind === "task"
      ? [target.task]
      : target.kind === "factory"
        ? [target.checkout, target.factory]
        : [target.scope, target.id, target.file]
  const identity = [target.endpointScope, target.project, target.kind, ...own]
  if (identity.some((part) => !part.trim() || part.includes("\0")))
    throw new Error("The request needs its exact endpoint, project and local target.")
  return JSON.stringify(identity)
}

export function localReference(ref: LocalAttachmentRef): string {
  if (
    !ref.path.trim() ||
    /[\0\r\n]/.test(ref.path) ||
    (/^[a-z][a-z\d+.-]*:/i.test(ref.path) && !/^[a-z]:[\\/]/i.test(ref.path))
  )
    throw new Error("The request contains an invalid local attachment reference.")
  return `${ref.label ? `${value(ref.label)}: ` : ""}${value(ref.path)}`
}

export function validateRequest(request: ContextualRequest): void {
  contextTargetKey(request.target)
  if (!request.page.trim() || !request.revision.trim())
    throw new Error("The request needs the page and its source revision.")
  if (!request.section?.trim() && !request.spot)
    throw new Error("The request needs a stable section or spot.")
  if (request.spot && (!Number.isFinite(request.spot.x) || !Number.isFinite(request.spot.y)))
    throw new Error("The request contains an invalid artifact spot.")
  if (
    request.places?.some(
      (entry) =>
        ![entry.x, entry.y, entry.width ?? 0, entry.height ?? 0].every(Number.isFinite) ||
        /[\0\r\n]/.test(entry.place),
    )
  )
    throw new Error("The request contains an invalid artifact place.")
  if (
    request.region &&
    ![request.region.x, request.region.y, request.region.width, request.region.height].every(
      Number.isFinite,
    )
  )
    throw new Error("The request contains an invalid artifact region.")
  if (request.canvas && !readCanvasRequest(request.canvas))
    throw new Error("Review the canvas targets and try again.")
  for (const ref of request.attachments ?? []) localReference(ref)
}
