// Session-kept state for the Artifacts Library screen.

import { useState } from "react"
import { LIBRARY_FIRST, type LibrarySort, type LibraryView } from "./model.ts"
import { type Layout, readViewState, writeViewState } from "./view-state.ts"

/** Kept with the screen for this session: what the person set up before opening an artifact. */
export type LibraryState = {
  view: LibraryView
  /** How the artifacts are drawn; the browser remembers it (view-state.ts). */
  layout: Layout
  query: string
  project: string
  sort: LibrarySort
  /** The person's own folds; null until they fold or unfold one (then the default no longer applies). */
  folded: Record<string, boolean> | null
  /** Folds while a search is on; cleared with the search, so the person's own come back. */
  searchFolded: Record<string, boolean>
  shown: Record<string, number>
  preview: string | null
  scroll: number
  /** The row to give focus back to on return. */
  focus: string | null
  focusArea: string | null
  favoriteShown: number
  /** Rows renamed during this search: they stay listed until the search changes. */
  pinned: string[]
  /** Recently deleted, under Archived, is open. */
  deletedOpen: boolean
  deletedShown: number
}

const initialState = (): LibraryState => {
  const saved = readViewState()
  return {
    view: "library",
    layout: saved.layout,
    query: "",
    project: "",
    sort: "changed",
    folded: null,
    searchFolded: {},
    shown: {},
    preview: null,
    scroll: 0,
    focus: null,
    focusArea: null,
    favoriteShown: LIBRARY_FIRST,
    pinned: [],
    deletedOpen: false,
    deletedShown: LIBRARY_FIRST,
  }
}

let kept: LibraryState = initialState()

/** For tests: start each with a fresh Library screen. */
export function resetLibraryState(): void {
  kept = initialState()
}

export function getKeptLibraryState(): LibraryState {
  return kept
}

export function saveLibraryScroll(scroll: number): void {
  kept = { ...kept, scroll }
}

export function useLibraryState(): [LibraryState, (patch: Partial<LibraryState>) => void] {
  const [state, setState] = useState<LibraryState>(kept)
  const set = (patch: Partial<LibraryState>) =>
    setState((was) => {
      const next = { ...was, ...patch }
      kept = next
      if (next.layout !== was.layout) writeViewState({ layout: next.layout })
      return next
    })
  return [state, set]
}

/** Focuses the row that was opened, or View when it is gone; the element that has the focus now. */
export function restoreLibraryFocus(body: HTMLDivElement | null): HTMLElement | null {
  if (kept.focus === null) return null
  const escapedFocus = CSS.escape(kept.focus)
  const escapedArea = CSS.escape(kept.focusArea ?? "")
  const el =
    document.querySelector<HTMLElement>(
      `[data-library-location="${escapedArea}"] .lib-title[data-lib="${escapedFocus}"]`,
    ) ??
    document.querySelector<HTMLElement>(`.lib-title[data-lib="${escapedFocus}"]`) ??
    body?.closest('[data-testid="artifacts-page"]')?.querySelector<HTMLElement>(".lib-view") ??
    null
  el?.focus({ preventScroll: true })
  return el
}
