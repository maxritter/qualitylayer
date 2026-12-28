// Point and ask in the Plan's artifact preview dialog (App Model artifact-feedback, "Select precisely"
// and "Ask at the place"): Annotate chooses places on the screen as Feedback does on an artifact page,
// and the same quick field opens at them, drawn inside the dialog. The words go to the task's planner.

import { useCallback, useEffect, useRef, useState } from "react"
import type { ArtifactAnchor } from "../../core/artifact/format.ts"
import type { MessageDraft } from "../agent-window/conversation/context-draft.ts"
import { type QuickAskResult, sendQuickAsk, sentOrLeft } from "../quick-ask/deliver.ts"
import { closeQuickAskOn, openQuickAsk, type QuickAskMark } from "../quick-ask/store.ts"
import type { ArtifactPageMark } from "./ArtifactPage.tsx"
import type { ArtifactMark } from "./ArtifactPageFrame.tsx"
import { type ArtifactMarkControls, useArtifactSelection } from "./use-artifact-selection.ts"
import { useShowAdding } from "./use-show-adding.ts"

/** The layer the dialog's quick field is drawn in. */
export const PREVIEW_SURFACE = "preview"

export type PreviewAsk = {
  /** The task whose session (its planner) takes the words. */
  task: string
  agentName?: string
  /** The quick field for places chosen on a page of the preview. */
  mark: (file: string, title: string, mark: ArtifactPageMark) => QuickAskMark
  /** No session takes them: the words are kept as the artifact's feedback, which wakes the planner. */
  comment?: (file: string, text: string, spot?: ArtifactAnchor) => Promise<unknown>
}

/** Into the planner's session; with none open, as the artifact's feedback (words only) on its place. */
export function previewDelivery(ask: PreviewAsk, file: () => string | undefined) {
  return async (draft: MessageDraft, place?: ArtifactAnchor): Promise<QuickAskResult> => {
    const sent = await sendQuickAsk(ask.task, draft, { wait: 1500 })
    const page = file()
    const { comment } = ask
    if (!comment || !page || draft.files.length) return sent
    return sentOrLeft(sent, () => comment(page, draft.text, place))
  }
}

export function usePreviewAsk({
  open,
  ask,
  file,
  title,
  html,
  drawn = html,
  initialAnnotate,
  close,
}: {
  open: boolean
  ask: PreviewAsk | null | undefined
  file: string | undefined
  title: string
  html: string
  /** What the frame drew, where the person's own typing changed the page since: its places still stand. */
  drawn?: string
  initialAnnotate: boolean
  close: () => void
}) {
  const canAsk = Boolean(ask)
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (open) setArmed(initialAnnotate && canAsk)
  }, [open, initialAnnotate, canAsk])
  const tellRef = useRef<((data: Record<string, unknown>) => void) | null>(null)
  const tell = useCallback((data: Record<string, unknown>) => tellRef.current?.(data), [])
  const selection = useArtifactSelection({ tell, revision: drawn, page: file, onArmed: setArmed })
  const shown = useRef(html)
  shown.current = html
  const latest = useRef({ ask, file, title })
  latest.current = { ask, file, title }

  const clearPlaces = selection.clear
  const drop = useCallback(() => {
    clearPlaces()
    closeQuickAsk()
  }, [clearPlaces])
  // Annotate off or the dialog closing: no place stays chosen, the field closes.
  useEffect(() => {
    if (!armed || !open) drop()
  }, [armed, open, drop])
  // Another screen (or a revision of this one) draws other parts.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another page is what drops the places
  useEffect(() => drop(), [file, drawn])
  useEffect(() => () => closeQuickAsk(), [])

  const onMark = usePreviewMarks(selection, latest, shown)

  /** Escape: the first clears the places, the second leaves Annotate, the third closes the dialog. */
  const handleEscape = () => {
    if (selection.places.length > 0) drop()
    else if (armed) setArmed(false)
    else close()
  }

  return {
    canAsk,
    armed,
    setArmed,
    places: selection.places.length,
    adding: selection.adding,
    pins: selection.pins,
    tellRef,
    onMark: canAsk ? onMark : undefined,
    handleEscape,
  }
}

/** Opens the quick field at the places chosen, and again whenever their controls change. */
function usePreviewMarks(
  selection: ReturnType<typeof useArtifactSelection>,
  latest: {
    current: { ask: PreviewAsk | null | undefined; file: string | undefined; title: string }
  },
  shown: { current: string },
) {
  const issue = (said: ArtifactMark, controls: ArtifactMarkControls) => {
    const { ask: now, file: page, title: name } = latest.current
    if (!now || !page) return
    const pageHtml = shown.current
    const mark: ArtifactPageMark = {
      ...said,
      file: page,
      html: pageHtml,
      current: () => shown.current === pageHtml,
      controls,
    }
    openQuickAsk({ ...now.mark(page, name, mark), surface: PREVIEW_SURFACE })
  }
  const withControls = (places: ArtifactMark[], id: string): ArtifactMarkControls => ({
    id,
    places,
    widen: selection.widen,
    remove: (index) => {
      const rest = selection.remove(index)
      const last = rest.at(-1)
      if (last) issue(last, withControls(rest, id))
      else closeQuickAsk()
    },
    add: selection.add,
    adding: selection.adding,
    sending: selection.sending,
    settled: selection.settled,
    closed: selection.clear,
  })
  const onMark = (said: ArtifactMark) => {
    const { places, id } = selection.receive(said)
    const last = places.at(-1)
    if (last) issue(last, withControls(places, id))
  }
  useShowAdding(selection, issue, withControls)
  return onMark
}

function closeQuickAsk() {
  closeQuickAskOn(PREVIEW_SURFACE)
}
