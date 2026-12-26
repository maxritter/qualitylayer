// Annotate on an artifact's page (App Model artifact-feedback): the button arms it, each click chooses a
// place, selected words offer the same field. Leaving the page, its state or its size drops the places,
// because they were about parts that are no longer drawn.

import { type RefObject, useCallback, useEffect, useRef, useState } from "react"
import { dropDraft } from "../quick-ask/store.ts"
import type { ArtifactMark } from "./ArtifactPageFrame.tsx"
import type { FolderPageState } from "./artifact-folder-page.ts"
import type { ArtifactPageMark } from "./artifact-page-props.ts"
import { type ArtifactMarkControls, useArtifactSelection } from "./use-artifact-selection.ts"
import { useShowAdding } from "./use-show-adding.ts"

type Mark = (said: ArtifactMark, controls?: ArtifactMarkControls) => void

type Options = {
  folder: Pick<FolderPageState, "shownFile" | "paged" | "onEntry" | "current">
  /** The page on the screen. */
  html: string | null
  tellRef: RefObject<((data: Record<string, unknown>) => void) | null>
  onMark: ((mark: ArtifactPageMark) => void) | undefined
  onUnmark: (() => void) | undefined
  /** Changes with the parts that are drawn: another page, state or device size. */
  drawn: string
  /** Changes when the page is loaded anew. */
  reload: number
  /** Where a change sent as a variation lands; absent where nothing can be varied. */
  showVariations: (() => void) | undefined
  /** Another mark: what the last revision changed is no longer the subject. */
  onChoose: () => void
}

/** Says a mark with the page it was made on; undefined where nobody can mark. */
function useMark({ folder, html, onMark }: Pick<Options, "folder" | "html" | "onMark">) {
  const shown = useRef(html)
  shown.current = html
  if (onMark === undefined || html === null) return undefined
  const { shownFile, paged, onEntry, current } = folder
  const page = paged && !onEntry ? current?.page : undefined
  const mark: Mark = (said, controls) =>
    onMark({
      ...said,
      file: shownFile,
      html,
      current: () => shown.current === html,
      ...(page !== undefined ? { page } : {}),
      ...(controls ? { controls } : {}),
    })
  return mark
}

type Selection = ReturnType<typeof useArtifactSelection>

/** Leaving the page closes its field and drops the words kept for it: they were about its places. */
function useDropOnLeave(selection: Selection, unmark: RefObject<(() => void) | undefined>) {
  const chosen = useRef(0)
  chosen.current = selection.places.length
  useEffect(
    () => () => {
      if (chosen.current === 0) return
      unmark.current?.()
      dropDraft()
    },
    [unmark],
  )
}

/** What the open field can do with the places, for one mark of them. */
function controlsOf(
  selection: Selection,
  mark: Mark | undefined,
  unmark: RefObject<(() => void) | undefined>,
  showVariations: (() => void) | undefined,
) {
  const withControls = (
    places: ArtifactMark[],
    id: string,
    prefill?: string,
  ): ArtifactMarkControls => ({
    id,
    places,
    widen: selection.widen,
    remove: (index) => {
      const rest = selection.remove(index)
      const last = rest.at(-1)
      if (last) mark?.(last, withControls(rest, id))
      else unmark.current?.()
    },
    add: selection.add,
    adding: selection.adding,
    sending: selection.sending,
    settled: selection.settled,
    closed: selection.clear,
    ...(showVariations ? { showVariations } : {}),
    ...(prefill ? { prefill } : {}),
  })
  return withControls
}

/** Turning Annotate off, or another drawing of the page, leaves no place behind. */
function useCleared(
  { armed, drawn }: { armed: boolean; drawn: string },
  selection: Selection,
  unmark: RefObject<(() => void) | undefined>,
) {
  const drop = useRef(() => undefined as undefined)
  drop.current = () => {
    selection.clear()
    unmark.current?.()
    return undefined
  }
  const places = useRef(0)
  places.current = selection.places.length
  useEffect(() => {
    if (!armed && places.current > 0) drop.current()
  }, [armed])
  const lastDrawn = useRef(drawn)
  useEffect(() => {
    if (lastDrawn.current === drawn) return
    lastDrawn.current = drawn
    drop.current()
  }, [drawn])
}

export function useArtifactFeedback(options: Options) {
  const { folder, html, tellRef, onUnmark, drawn, reload, showVariations, onChoose } = options
  const [armed, setArmed] = useState(false)
  const [words, setWords] = useState<ArtifactMark | null>(null)
  const button = useRef<HTMLButtonElement | null>(null)
  const unmark = useRef(onUnmark)
  unmark.current = onUnmark
  const tell = useCallback((data: Record<string, unknown>) => tellRef.current?.(data), [tellRef])
  const selection = useArtifactSelection({
    tell,
    revision: html,
    page: folder.shownFile,
    onArmed: setArmed,
  })
  useDropOnLeave(selection, unmark)
  useCleared({ armed, drawn }, selection, unmark)
  const mark = useMark(options)
  const marks = mark !== undefined
  // biome-ignore lint/correctness/useExhaustiveDependencies: these changes are what reset it
  useEffect(() => {
    setArmed(false)
    setWords(null)
  }, [folder.shownFile, reload, marks])

  /** Escape: the first clears the places, the second leaves Annotate. */
  const disarm = useCallback(
    (returnFocus: boolean) => {
      if (selection.places.length > 0) {
        selection.clear()
        unmark.current?.()
        return
      }
      setArmed(false)
      if (returnFocus) button.current?.focus({ preventScroll: true })
    },
    [selection],
  )
  const withControls = controlsOf(selection, mark, unmark, showVariations)
  useShowAdding(selection, mark, withControls)
  const choose = (said: ArtifactMark) => {
    onChoose()
    const { places, id } = selection.receive(said)
    const last = places.at(-1)
    if (last) mark?.(last, withControls(places, id))
  }
  /** The field about the page as a whole: no part to widen to and no place to add. */
  const askAbout = (said: ArtifactMark, prefill?: string) => {
    selection.clear()
    const {
      widen: _widen,
      add: _add,
      ...controls
    } = withControls([said], `page-${Date.now()}`, prefill)
    mark?.(said, controls)
  }
  /** The field about a view of the canvas: the places on the page have no part in it. */
  const askFromCanvas = (said: ArtifactMark) =>
    mark?.(said, withControls([said], `canvas-${Date.now()}`, ""))
  return {
    armed,
    setArmed,
    disarm,
    words,
    setWords,
    button,
    selection,
    marks,
    choose: marks ? choose : undefined,
    askAbout: marks ? askAbout : undefined,
    askFromCanvas: marks ? askFromCanvas : undefined,
  }
}
