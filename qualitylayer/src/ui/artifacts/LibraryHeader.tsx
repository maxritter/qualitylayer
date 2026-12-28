// The Artifacts page's header, one row: how many there are, which project they come from, the open
// archive, the search, the View menu, and the two ways to add an artifact. As the row gets narrower
// the buttons give up their words, never their names.

import { ArchiveIcon, ImportIcon, PlusIcon, XIcon } from "lucide-react"
import { useRef } from "react"
import { PageHead, PageScope, PageSearch } from "../kit/PageHead.tsx"
import type { LibraryProject } from "./LibraryActions.tsx"
import { LibraryViewMenu } from "./LibraryViewMenu.tsx"
import type { LibraryTotals } from "./library-derived.ts"
import type { LibraryState } from "./library-state.ts"
import "./library-head.css"

type HeaderProps = {
  hasData: boolean
  /** Nothing is kept yet: the page says how to start, so there is nothing to find. */
  blank: boolean
  resultCount: number
  counts: LibraryTotals
  query: string
  state: LibraryState
  set: (patch: Partial<LibraryState>) => void
  setQuery: (next: string) => void
  choices: LibraryProject[]
  onNew: () => void
  /** Absent where the page stands without the App's dialogs. */
  onOpenShared: ((button: HTMLElement) => void) | undefined
}

/** Open what somebody shared, beside New artifact. */
export function OpenSharedButton({
  onOpen,
  small = false,
}: {
  onOpen: HeaderProps["onOpenShared"]
  small?: boolean
}) {
  if (onOpen === undefined) return null
  return (
    <button
      type="button"
      className={small ? "q-btn sm" : "q-btn"}
      aria-label="Open shared"
      title="Open what somebody shared"
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <ImportIcon aria-hidden="true" size={15} />
      <span className="lib-fold-first">Open shared</span>
    </button>
  )
}

/** The archive is open: the mark says so, and leads back. */
function ArchiveMark({ onLeave }: { onLeave: () => void }) {
  const mark = useRef<HTMLButtonElement | null>(null)
  const leave = () => {
    // The mark goes with the archive: the focus stays in the header, on the menu that opened it.
    mark.current?.closest("header")?.querySelector<HTMLElement>(".lib-view")?.focus()
    onLeave()
  }
  return (
    <button
      ref={mark}
      type="button"
      className="lib-archive-mark"
      aria-label="Archived, back to the active ones"
      title="Back to the active ones"
      onClick={leave}
    >
      <ArchiveIcon size={13} aria-hidden="true" />
      Archived
      <XIcon size={13} aria-hidden="true" />
    </button>
  )
}

function Lead(props: HeaderProps) {
  const { hasData, blank, resultCount, query, state, set, choices } = props
  const summary = `${resultCount} ${resultCount === 1 ? "artifact" : "artifacts"}${query ? " matching your search" : ""}`
  return (
    <>
      <span className="pg-count" role="status" aria-label={summary}>
        {hasData && !blank ? resultCount : null}
      </span>
      {blank ? null : (
        <PageScope
          projects={choices.map(({ id, label }) => ({ id, name: label }))}
          value={state.project}
          onChange={(project) => set({ project })}
        />
      )}
      {state.view === "archived" ? <ArchiveMark onLeave={() => set({ view: "library" })} /> : null}
    </>
  )
}

export function LibraryHeader(props: HeaderProps) {
  const { blank, counts, state, set, setQuery, onNew, onOpenShared } = props
  return (
    <PageHead
      className="lib-head"
      title="Artifacts"
      lead={<Lead {...props} />}
      search={
        blank ? null : (
          <PageSearch
            label="Find an artifact"
            placeholder="Names, pages, projects…"
            value={state.query}
            onChange={setQuery}
          />
        )
      }
      actions={
        <>
          <LibraryViewMenu state={state} set={set} counts={counts} />
          {blank ? null : (
            <>
              <OpenSharedButton onOpen={onOpenShared} small />
              <button
                type="button"
                className="q-btn sm primary"
                aria-label="New artifact"
                title="New artifact"
                onClick={onNew}
              >
                <PlusIcon aria-hidden="true" size={15} />
                <span className="lib-fold-last">New artifact</span>
              </button>
            </>
          )}
        </>
      }
    />
  )
}
