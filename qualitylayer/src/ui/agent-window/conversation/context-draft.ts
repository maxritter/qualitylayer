import { readCanvasRequest } from "../../../core/artifact/canvas-assignment.ts"
import type { QuickAskResult } from "../../quick-ask/deliver.ts"
import {
  type ContextDraftTarget,
  type ContextualRequest,
  validateRequest,
} from "./contextual-request.ts"
import { serializeContextualRequest } from "./contextual-request-text.ts"

export {
  type ArtifactPlace,
  type ContextDraftTarget,
  type ContextualRequest,
  contextTargetKey,
} from "./contextual-request.ts"
export { serializeContextualRequest }

export type MessageDraft = {
  text: string
  files: readonly File[]
  id: string
  nativeQuestionId?: string
  nativeOwner?: string
  nativeChoices?: Record<string, NativeChoice>
  context?: ContextualRequest
  /** Its words stay where they were written until the agent got them, so a queue that ends lets it go. */
  recorded?: true
  /** The page that staged this draft hears when its agent receives it. */
  reportDelivery?(draft: MessageDraft, sent: QuickAskResult): Promise<QuickAskResult>
}

export type NativeChoice = string[] | { own: string }
export const nativeAnswerOwner = (run: {
  id: string
  generation: number
  nativeSession?: string
}): string =>
  JSON.stringify([run.id, run.nativeSession ?? null, run.nativeSession ? null : run.generation])

export const emptyMessageDraft = (): MessageDraft => ({
  text: "",
  files: [],
  id: crypto.randomUUID(),
})

export function sameDraftContent(a: MessageDraft, b: MessageDraft): boolean {
  if (a.text !== b.text || a.nativeQuestionId !== b.nativeQuestionId) return false
  if (
    a.nativeOwner !== b.nativeOwner ||
    JSON.stringify(a.nativeChoices) !== JSON.stringify(b.nativeChoices)
  )
    return false
  if (JSON.stringify(a.context) !== JSON.stringify(b.context)) return false
  return (
    a.files.length === b.files.length && a.files.every((file, index) => file === b.files[index])
  )
}

/** Context is an attachment, never a native question answer, approval or permission grant. */
export function contextualDraft(request: ContextualRequest): MessageDraft {
  validateRequest(request)
  return {
    id: crypto.randomUUID(),
    text: "",
    files: [],
    context: {
      ...request,
      target: { ...request.target },
      ...(request.canvas ? { canvas: readCanvasRequest(request.canvas) ?? undefined } : {}),
      ...(request.passage ? { passage: { ...request.passage } } : {}),
      ...(request.artifact ? { artifact: { ...request.artifact } } : {}),
      ...(request.spot ? { spot: { ...request.spot } } : {}),
      ...(request.region ? { region: { ...request.region } } : {}),
      ...(request.places ? { places: request.places.map((entry) => ({ ...entry })) } : {}),
      attachments: request.attachments?.map((ref) => ({ ...ref })),
    },
  }
}

export function removeDraftContext(draft: MessageDraft): MessageDraft {
  const { context: _context, reportDelivery: _reportDelivery, ...message } = draft
  return message
}

/** Explicit transport composition; callers must first display the removable context attachment. */
export function serializeMessageDraft(draft: MessageDraft): string {
  return [draft.text, draft.context ? serializeContextualRequest(draft.context) : ""]
    .filter(Boolean)
    .join("\n\n")
}

export type PassageSelection = { quote: string; before: string; after: string; section?: string }

/** The executing page makes relative /api requests to this endpoint; remote frames have their own origin. */
export function taskContextTarget(
  address: string,
  task: { id: string; project: string },
): ContextDraftTarget | undefined {
  let endpoint: URL
  try {
    endpoint = new URL("/api", address)
  } catch {
    return undefined
  }
  if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.origin === "null")
    return undefined
  if (!task.project.trim() || !task.id.startsWith(`${task.project}~`)) return undefined
  return { kind: "task", endpointScope: endpoint.origin, project: task.project, task: task.id }
}

export function isTaskDraftTarget(
  target: ContextDraftTarget | undefined,
  task: { id: string; project: string },
): boolean {
  if (target?.kind !== "task") return false
  return target.project === task.project && target.task === task.id
}

/** Hash the source already rendered, without reading a later file or sending its bytes anywhere. */
export async function taskPassageContext({
  target,
  title,
  page,
  source,
  passage,
}: {
  target: ContextDraftTarget
  title: string
  page: string
  source: string
  passage: PassageSelection
}): Promise<ContextualRequest> {
  const owner = { ...target }
  const selection = { ...passage }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source))
  const revision = `sha256:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`
  return {
    target: owner,
    title,
    page,
    revision,
    section: selection.section ?? "document-start",
    quote: selection.quote,
    passage: { before: selection.before, after: selection.after },
  }
}
