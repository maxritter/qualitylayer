// Which projects of the Artifacts list are folded and how many rows each one shows. A search has folds
// and rows of its own, so the person's come back when it is cleared.

import type { LibraryState } from "./library-state.ts"
import { LIBRARY_FIRST, LIBRARY_MORE, type LibraryGroup } from "./model.ts"

/** Beyond this many artifacts only the first project starts open. */
const MANY = 24

export function libraryFolds({
  state,
  set,
  groups,
  query,
  libraryCount,
}: {
  state: LibraryState
  set: (patch: Partial<LibraryState>) => void
  groups: LibraryGroup[]
  query: string
  libraryCount: number
}) {
  const searching = query !== ""
  const nonEmpty = groups.filter((group) => group.total > 0)
  const isFolded = ({ facts: { id } }: LibraryGroup) =>
    searching
      ? state.searchFolded[id] === true
      : (state.folded?.[id] ?? (libraryCount > MANY && nonEmpty[0]?.facts.id !== id))
  const asShown = () =>
    Object.fromEntries(nonEmpty.map((group) => [group.facts.id, isFolded(group)]))
  const toggle = (group: LibraryGroup) => {
    const next = { [group.facts.id]: !isFolded(group) }
    if (searching) set({ searchFolded: { ...state.searchFolded, ...next } })
    else set({ folded: { ...asShown(), ...next } })
  }
  const shownKey = (group: LibraryGroup) =>
    `${searching ? "q:" : ""}${state.view}:${group.facts.id}`
  const shown = (group: LibraryGroup) => state.shown[shownKey(group)] ?? LIBRARY_FIRST
  const showMore = (group: LibraryGroup) =>
    set({ shown: { ...state.shown, [shownKey(group)]: shown(group) + LIBRARY_MORE } })
  /** A move keeps what is open open: the default depends on which project is first. */
  const keeping = (onOrder: (ids: string[]) => void) => (ids: string[]) => {
    if (!searching && state.folded === null) set({ folded: asShown() })
    onOrder(ids)
  }
  const setQuery = (next: string) =>
    set({
      query: next,
      pinned: [],
      deletedShown: LIBRARY_FIRST,
      searchFolded: {},
      shown: Object.fromEntries(
        Object.entries(state.shown).filter(([key]) => !key.startsWith("q:")),
      ),
    })
  return { isFolded, toggle, shown, showMore, keeping, setQuery }
}
