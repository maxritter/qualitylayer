// Comments on an artifact's page. While the page is edited a click chooses a place and the words wait
// there until Done; outside Edit selected words offer the same field, and it sends at once. Leaving the
// page, its state or its size drops the places, because they were about parts that are no longer drawn;
// words in an open comment are kept as one first.

import { type RefObject, useCallback, useEffect, useRef, useState } from "react"
import { shownArtifactRevision } from "../../core/artifact/review-revision.ts"
import { dropDraft } from "../quick-ask/store.ts"
import type { ArtifactMark } from "./ArtifactPageFrame.tsx"
import type { FolderPageState } from "./artifact-folder-page.ts"
import type { ArtifactPageMark } from "./artifact-page-props.ts"
import { useEditComments } from "./edit/use-edit-comments.ts"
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
  /** The page is being edited: its comments wait for Done. */
  editing: boolean
  /** Names the page for the comments that wait on it. */
  page: string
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
type Unmark = RefObject<(() => void) | undefined>

/** Leaving the page closes its field and drops the words kept for it: they were about its places. */
function useDropOnLeave(selection: Selection, unmark: Unmark, settle: () => void) {
  const latest = useRef({ chosen: 0, settle })
  latest.current = { chosen: selection.places.length, settle }
  useEffect(
    () => () => {
      const { chosen, settle: keepWords } = latest.current
      if (chosen === 0) return
      keepWords()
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
  unmark: Unmark,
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

/** Edit ends, or another drawing of the page: no place is left behind, and no words are lost. */
function useCleared(
  { editing, drawn }: Pick<Options, "editing" | "drawn">,
  selection: Selection,
  unmark: Unmark,
  settle: () => void,
) {
  const drop = useRef(() => undefined as undefined)
  drop.current = () => {
    settle()
    selection.clear()
    unmark.current?.()
    return undefined
  }
  const places = useRef(0)
  places.current = selection.places.length
  useEffect(() => {
    if (!editing && places.current > 0) drop.current()
  }, [editing])
  const lastDrawn = useRef(drawn)
  useEffect(() => {
    if (lastDrawn.current === drawn) return
    lastDrawn.current = drawn
    drop.current()
  }, [drawn])
}

const stays = () => undefined

export function useArtifactFeedback(options: Options) {
  const { folder, html, tellRef, onUnmark, editing, drawn, reload, showVariations } = options
  const [words, setWords] = useState<ArtifactMark | null>(null)
  const unmark = useRef(onUnmark)
  unmark.current = onUnmark
  const tell = useCallback((data: Record<string, unknown>) => tellRef.current?.(data), [tellRef])
  const selection = useArtifactSelection({
    tell,
    revision: html,
    page: folder.shownFile,
    onArmed: stays,
  })
  const revision = shownArtifactRevision(html)
  const mark = useMark(options)
  const marks = mark !== undefined
  const withControls = controlsOf(selection, mark, unmark, showVariations)
  const comments = useEditComments({
    page: options.page,
    selection,
    show: (last, places, id) => mark?.(last, controlsFor(places, id)),
    close: () => unmark.current?.(),
  })
  const controlsFor = (places: ArtifactMark[], id: string): ArtifactMarkControls => {
    const base = withControls(places, id)
    return editing ? comments.controls(places, base) : base
  }
  useDropOnLeave(selection, unmark, comments.settle)
  useCleared(
    { editing, drawn: editing ? `${drawn}\n${revision ?? ""}` : drawn },
    selection,
    unmark,
    comments.settle,
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: these changes are what reset it
  useEffect(() => setWords(null), [folder.shownFile, reload, marks])
  useShowAdding(selection, mark, controlsFor)

  const choose = (said: ArtifactMark) => {
    options.onChoose()
    comments.choose(revision ? { ...said, reviewRevision: revision } : said)
  }
  /** The field about the page as a whole: no part to widen to and no place to add. */
  const askAbout = (said: ArtifactMark, prefill?: string) => {
    comments.settle()
    selection.clear()
    const {
      widen: _widen,
      add: _add,
      ...controls
    } = withControls([said], `page-${Date.now()}`, prefill)
    mark?.(said, controls)
  }
  /** The field about a view of the canvas: the places on the page have no part in it. */
  const askFromCanvas = (said: ArtifactMark) => {
    comments.settle()
    mark?.(said, withControls([said], `canvas-${Date.now()}`, ""))
  }
  /** Escape on the page: the chosen places go, and the field that asks about them. */
  const letGo = () => {
    if (selection.places.length === 0) return false
    selection.clear()
    unmark.current?.()
    return true
  }
  return {
    letGo,
    words,
    setWords,
    selection,
    comments,
    marks,
    choose: marks ? choose : undefined,
    askAbout: marks ? askAbout : undefined,
    askFromCanvas: marks ? askFromCanvas : undefined,
  }
}
