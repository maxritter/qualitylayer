import { toast } from "sonner"
import type { ArtifactAnchor } from "../../core/artifact/format.ts"
import { shownArtifactRevision } from "../../core/artifact/review-revision.ts"
import type {
  ContextDraftTarget,
  ContextualRequest,
  MessageDraft,
} from "../agent-window/conversation/context-draft.ts"
import { openContextualDraft } from "../agent-window/conversation/context-draft-store.ts"
import { type Api, api as sourceApi } from "../api.ts"
import type { ArtifactPageMark } from "../artifact/ArtifactPage.tsx"
import type { DesignPlaces } from "../design/use-design-selection.ts"
import { placeName, placesContext, selectionFields } from "../quick-ask/artifact-selection.ts"
import { artifactAskKey, type QuickAskResult, sendQuickAsk } from "../quick-ask/deliver.ts"
import { clip, type QuickAskMark } from "../quick-ask/store.ts"

export type ArtifactContextAddress = { scope: "project" | "task"; id: string; file: string }
export type ArtifactContextReader = {
  context(
    address: ArtifactContextAddress,
  ): Promise<{ revision: string; prompt?: string; folder?: string }>
}
export const artifactSourceContext: ArtifactContextReader = {
  context: (address) => sourceApi.artifactContext(address, address.file),
}

export type ArtifactShownSource = {
  file: string
  html: string
  load(): Promise<string>
  current(): boolean
}

export function artifactContextTarget(
  address: string,
  project: string,
  file: string,
): ContextDraftTarget | undefined {
  try {
    const endpoint = new URL(address)
    if (!["http:", "https:"].includes(endpoint.protocol) || !project || !file) return undefined
    return {
      kind: "artifact",
      endpointScope: endpoint.origin,
      project,
      scope: "project",
      id: project,
      file,
    }
  } catch {
    return undefined
  }
}

const SPOT_KEPT = "The artifact is still opening. Your selected spot is kept; try again."
const WORDS_KEPT = "The artifact is still opening. Your words are kept; try again."

/** A project's artifact and the reader of its context; without either it is still opening. */
function projectArtifact(
  target: ContextDraftTarget | undefined,
  api: Pick<Api, "artifactContext">,
  opening: string,
) {
  const read = api.artifactContext
  if (target?.kind !== "artifact" || target.scope !== "project" || !read) throw new Error(opening)
  return { artifact: target, read: read.bind(api) }
}

/**
 * A mark on a standalone artifact (a spot, an area, words): its Conversation opens with the place as
 * context, ready for the person's words. A problem is said, never thrown into the viewer; true once
 * the draft waits there.
 */
export function askArtifactAgentAt({
  api,
  target,
  title,
  mark,
  open,
}: {
  api: Pick<Api, "artifactContext">
  target: ContextDraftTarget | undefined
  title: string
  mark: { x: number; y: number; section?: string; quote: string; file: string | null; html: string }
  open(): void
}): Promise<boolean> {
  const file = mark.file ?? (target?.kind === "artifact" ? target.file : "")
  return askArtifactAgent({
    api,
    target,
    title,
    spot: { x: mark.x, y: mark.y, ...(mark.section ? { section: mark.section } : {}) },
    quote: mark.quote || title,
    source: { file, html: mark.html, load: () => Promise.resolve(mark.html), current: () => true },
    open,
  }).then(
    () => true,
    (cause: unknown) => {
      toast.error(cause instanceof Error ? cause.message : "The agent could not be asked.")
      return false
    },
  )
}

export async function askArtifactAgent({
  api,
  target,
  title,
  spot,
  quote,
  source,
  open,
}: {
  api: Pick<Api, "artifactContext">
  target: ContextDraftTarget | undefined
  title: string
  spot: ArtifactAnchor
  quote: string
  source?: ArtifactShownSource
  open(): void
}) {
  const { artifact, read } = projectArtifact(target, api, SPOT_KEPT)
  if (!source || source.file !== artifact.file || !source.current()) throw new Error(SPOT_KEPT)
  const context = await read({ scope: artifact.scope, id: artifact.id }, artifact.file)
  const currentHtml = await source.load()
  if (!source.current() || currentHtml !== source.html)
    throw new Error("The artifact changed. Select the spot again; your request is kept.")
  const request: ContextualRequest = {
    target: { ...artifact },
    title,
    page: source.file,
    revision: context.revision,
    ...(spot.section ? { section: spot.section } : {}),
    spot: { x: spot.x, y: spot.y },
    quote,
  }
  if (!openContextualDraft(request, open))
    throw new Error(
      "The draft limit is full. Your selected spot is kept; send or remove a draft and try again.",
    )
}

/**
 * A place chosen with Feedback on a Library artifact (App Model artifact-feedback, "Ask at the
 * place"): the quick field opens under it, the same as on a task's artifact. Its context names the
 * artifact, the page's current revision and every place; the words go to the artifact's own agent.
 */
export function libraryArtifactMark({
  api,
  target,
  title,
  mark,
}: {
  api: Pick<Api, "artifactContext">
  target: ContextDraftTarget | undefined
  title: string
  mark: ArtifactPageMark
}): QuickAskMark {
  const last = mark.boxes.at(-1)
  const at =
    mark.mark === "spot" && mark.point
      ? { x: mark.point.x - 20, y: mark.point.y + 18 }
      : { x: mark.boxes[0]?.x ?? 24, y: (last?.y ?? 24) + (last?.height ?? 0) + 6 }
  const place = `${title} › ${placeName(mark)}`
  const sized = mark.width !== undefined && mark.height !== undefined
  return {
    kind: "artifact",
    place,
    quote: mark.quote || title,
    at,
    boxes: mark.mark === "spot" ? [] : mark.boxes,
    ...(mark.mark === "region" ? { region: true } : {}),
    ...selectionFields(mark),
    ...(mark.canvas ? { canvas: mark.canvas } : {}),
    context: async (): Promise<ContextualRequest> => {
      const { artifact, read } = projectArtifact(target, api, WORDS_KEPT)
      const file = mark.file ?? artifact.file
      const stamped = mark.reviewRevision ?? shownArtifactRevision(mark.html)
      if (!stamped && mark.current && !mark.current())
        throw new Error("The page changed · Select again")
      // Launch validation uses the whole live artifact witness; the request record keeps the seen page.
      const { revision } = await read({ scope: artifact.scope, id: artifact.id }, file)
      return {
        target: { ...artifact },
        title,
        page: file,
        revision,
        ...(mark.section ? { section: mark.section } : {}),
        spot: { x: mark.x, y: mark.y },
        ...(sized && mark.mark !== "spot"
          ? {
              region: {
                x: mark.x,
                y: mark.y,
                width: mark.width as number,
                height: mark.height as number,
              },
            }
          : {}),
        quote: clip(mark.quote || title, 600),
        place,
        mark: "artifact",
        ...placesContext(mark),
        ...(mark.canvas ? { canvas: mark.canvas } : {}),
      }
    },
  }
}

/**
 * Parts chosen on a design artifact's screen (App Model artifact-feedback, "Select precisely"): the
 * same quick field as on a page. The agent gets the screen's address as the section and each part's
 * path and id in the design's JSON, so it edits exactly that part.
 */
export function designArtifactMark({
  api,
  target,
  title,
  file,
  selection,
}: {
  api: Pick<Api, "artifactContext">
  target: ContextDraftTarget | undefined
  title: string
  file: string
  selection: DesignPlaces
}): QuickAskMark | null {
  const last = selection.places.at(-1)
  if (!last) return null
  const parts = selection.places.filter((entry) => entry.nodeId)
  return {
    kind: "artifact",
    id: selection.id,
    place: `${title} › ${last.name}`,
    quote: last.quote || last.name,
    // Under the lowest place, so the field covers none of them.
    at: {
      x: last.rect.x,
      y: Math.max(...selection.places.map((entry) => entry.rect.y + entry.rect.height)) + 6,
    },
    boxes: [],
    avoid: selection.places.map((entry) => entry.rect),
    path: last.path,
    ...(selection.widen ? { onWiden: selection.widen } : {}),
    // Sent places become numbered pins on the screen; a failed or staged send leaves none.
    ...(selection.sending ? { onSending: selection.sending } : {}),
    ...(selection.settled ? { onSettled: selection.settled } : {}),
    others: selection.places.slice(0, -1).map((other, index) => ({
      key: other.nodeId || other.name,
      name: other.name,
      onRemove: () => selection.remove?.(index),
    })),
    ...(selection.add ? { onAddPlace: selection.add } : {}),
    ...(selection.prefill ? { prefill: selection.prefill } : {}),
    onClose: selection.clear,
    context: async (): Promise<ContextualRequest> => {
      const { artifact, read } = projectArtifact(target, api, WORDS_KEPT)
      const context = await read({ scope: artifact.scope, id: artifact.id }, file)
      return {
        target: { ...artifact },
        title,
        page: file,
        revision: context.revision,
        section: selection.section,
        place: `${title} › ${last.name}`,
        mark: "artifact",
        quote: clip(last.quote || last.name, 600),
        ...(parts.length
          ? {
              places: parts.map((entry) => ({
                place: entry.path.join(" › "),
                ...entry.box,
                selector: entry.nodeId,
                quote: clip(entry.quote || entry.name, 300),
              })),
            }
          : {}),
      }
    },
  }
}

/**
 * Where a Library artifact's quick message goes: into its running agent's conversation or terminal;
 * with no agent running, into the agent panel with the words kept, where starting it sends them.
 */
export function libraryArtifactDelivery({
  target,
  running,
  validate,
  blocked,
  open,
}: {
  target: ContextDraftTarget | undefined
  running: boolean
  validate?: () => boolean
  blocked?: boolean
  open(): void
}) {
  return async (draft: MessageDraft): Promise<QuickAskResult> => {
    if (target?.kind !== "artifact")
      return { status: "failed", reason: "The artifact is still opening. Try again." }
    if (blocked)
      return {
        status: "failed",
        reason: "The artifact agent is working on another page. Your request is kept.",
      }
    if (running)
      return sendQuickAsk(artifactAskKey(target), draft, { show: open, wait: 4000, validate })
    if (!draft.context)
      return { status: "failed", reason: "The marked place could not be read. Mark it again." }
    const { text, files, reportDelivery } = draft
    if (!openContextualDraft(draft.context, open, { text, files, reportDelivery }))
      return {
        status: "failed",
        reason: "The draft limit is full. Send or remove a draft and try again.",
      }
    return { status: "staged", where: "panel" }
  }
}

/** The quick field's receiver key for a Library artifact's agent. */
export const libraryAskKey = (target: ContextDraftTarget | undefined, file: string): string =>
  target?.kind === "artifact" ? artifactAskKey(target) : `artifact:${file}`
