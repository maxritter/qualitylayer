// The Artifacts page's header: how many there are, which project they come from, the search, the two
// views and how the open one is sorted and drawn.

import {
  ArchiveIcon,
  ArrowUpDownIcon,
  ImportIcon,
  LayoutGridIcon,
  ListIcon,
  PlusIcon,
  ShapesIcon,
} from "lucide-react"
import { useId } from "react"
import { FieldSelect } from "../kit/FieldSelect.tsx"
import { PageHead, PageScope, PageSearch, PageTabs } from "../kit/PageHead.tsx"
import type { LibraryProject } from "./LibraryActions.tsx"
import type { LibraryState } from "./library-state.ts"
import { LIBRARY_SORTS } from "./model.ts"

/** The two views, each with its meaning-map mark: the Library's active artifacts and the archived ones. */
const VIEWS = [
  { id: "library", label: "Active", icon: ShapesIcon },
  { id: "archived", label: "Archived", icon: ArchiveIcon },
] as const

type HeaderProps = {
  hasData: boolean
  /** Nothing is kept yet: the page says how to start, so there is nothing to find or sort. */
  blank: boolean
  resultCount: number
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
      onClick={(event) => onOpen(event.currentTarget)}
    >
      <ImportIcon aria-hidden="true" size={15} />
      Open shared
    </button>
  )
}

function LibraryTools({ state, set }: Pick<HeaderProps, "state" | "set">) {
  const layoutName = useId()
  return (
    <>
      <div className="lib-sort">
        <FieldSelect
          label="Sort"
          value={state.sort}
          icon={<ArrowUpDownIcon aria-hidden="true" />}
          options={LIBRARY_SORTS.map(([value, label]) => ({ value, label }))}
          onChange={(sort) => set({ sort })}
        />
      </div>
      <fieldset className="ds-seg lib-layout" aria-label="Layout">
        {(["list", "gallery"] as const).map((layout) => {
          const title = layout === "list" ? "List" : "Gallery"
          const Icon = layout === "list" ? ListIcon : LayoutGridIcon
          return (
            <label key={layout} data-on={state.layout === layout || undefined} title={title}>
              <input
                type="radio"
                className="lib-layout-input"
                name={layoutName}
                value={layout}
                aria-label={title}
                checked={state.layout === layout}
                aria-checked={state.layout === layout}
                onChange={() => set({ layout })}
              />
              <Icon aria-hidden="true" />
            </label>
          )
        })}
      </fieldset>
    </>
  )
}

export function LibraryHeader(props: HeaderProps) {
  const { hasData, blank, resultCount, query, state, set, setQuery, choices } = props
  const { onNew, onOpenShared } = props
  const summary = `${resultCount} ${resultCount === 1 ? "artifact" : "artifacts"}${query ? " matching your search" : ""}`
  return (
    <PageHead
      className="lib-head"
      title="Artifacts"
      lead={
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
        </>
      }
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
        blank ? null : (
          <>
            <OpenSharedButton onOpen={onOpenShared} small />
            <button type="button" className="q-btn sm primary" onClick={onNew}>
              <PlusIcon aria-hidden="true" size={15} />
              New artifact
            </button>
          </>
        )
      }
      tabs={
        <PageTabs
          label="Show"
          className="lib-views"
          tabs={VIEWS}
          active={state.view}
          onSelect={(view) => set({ view })}
        />
      }
      tools={blank ? null : <LibraryTools state={state} set={set} />}
    />
  )
}
