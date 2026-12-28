// One project of the Artifacts list with its artifacts, the empty states, and Favorites.

import { cn } from "cn"
import { ArchiveIcon, PlusIcon, ShapesIcon, XIcon } from "lucide-react"
import type { Api } from "../api.ts"
import type { Route } from "../hooks.ts"
import { PageEmpty, PageNoMatch } from "../kit/PageHead.tsx"
import type { ProjectOrder } from "../sidebar/use-project-order.ts"
import type { LibraryProject } from "./LibraryActions.tsx"
import { LibraryGroupHead, type ProjectMenuOpener } from "./LibraryGroupHead.tsx"
import { OpenSharedButton } from "./LibraryHeader.tsx"
import { LibraryList } from "./LibraryRow.tsx"
import type { LibraryState } from "./library-state.ts"
import { LIBRARY_MORE, type LibraryGroup, type LibraryRow, type LibraryView } from "./model.ts"

export function LibraryEmptyState({
  query,
  view,
  onClearQuery,
}: {
  query: string
  view: LibraryView
  onClearQuery: () => void
}) {
  if (query !== "")
    return (
      <PageNoMatch testId="artifacts-nothing" title={`No artifact matches “${query}”`}>
        <button type="button" className="q-btn sm" onClick={onClearQuery}>
          <XIcon size={15} aria-hidden="true" />
          Clear search
        </button>
      </PageNoMatch>
    )
  if (view === "archived")
    return <PageNoMatch testId="artifacts-nothing" icon={ArchiveIcon} title="Nothing archived" />
  return <PageNoMatch testId="artifacts-nothing" icon={ShapesIcon} title="No artifacts here yet" />
}

/** The Library before its first artifact. */
export function LibraryBlank({
  onNew,
  onOpenShared,
}: {
  onNew: () => void
  onOpenShared: ((button: HTMLElement) => void) | undefined
}) {
  return (
    <PageEmpty
      testId="artifacts-nothing"
      icon={ShapesIcon}
      title="No artifacts yet"
      text="Designs, diagrams and pages your agents draw. Start one here, or save one from a task’s Files."
    >
      <button type="button" className="q-btn primary" onClick={onNew}>
        <PlusIcon aria-hidden="true" size={15} />
        New artifact
      </button>
      <OpenSharedButton onOpen={onOpenShared} />
    </PageEmpty>
  )
}

export function LibraryGroupSection({
  group,
  folded,
  limit,
  query,
  state,
  set,
  now,
  api,
  choices,
  reload,
  go,
  open,
  onToggle,
  onShowMore,
  onNew,
  order,
  onMenu,
}: {
  group: LibraryGroup
  folded: boolean
  limit: number
  query: string
  state: LibraryState
  set: (patch: Partial<LibraryState>) => void
  now: number
  api: Api
  choices: LibraryProject[]
  reload: () => void
  go: (route: Route) => void
  open: (row: LibraryRow, location: string) => void
  onToggle: () => void
  onShowMore: () => void
  onNew: () => void
  /** How the project is dragged and where another one lands on it. */
  order: Pick<ProjectOrder, "marks" | "target" | "handle">
  /** Absent where the page stands without the App's saved looks. */
  onMenu: ProjectMenuOpener | undefined
}) {
  return (
    <section
      className={cn("lib-prj", order.marks(group.facts.id))}
      data-project={group.facts.id}
      data-testid="artifacts-group"
      aria-label={group.facts.label}
      {...order.target(group.facts.id)}
    >
      <LibraryGroupHead
        group={group}
        folded={folded}
        query={query}
        view={state.view}
        now={now}
        drag={order.handle(group.facts.id)}
        onToggle={onToggle}
        onNew={onNew}
        onMenu={onMenu}
      />
      {!folded && group.rows.length > 0 ? (
        <>
          <LibraryList
            items={group.rows.slice(0, limit).map((row) => ({ row, group }))}
            location={group.facts.id}
            state={state}
            set={set}
            now={now}
            api={api}
            choices={choices}
            reload={reload}
            go={go}
            open={open}
          />
          {group.rows.length > limit ? (
            <div className="lib-more-row">
              <button type="button" className="q-btn sm" onClick={onShowMore}>
                Show {Math.min(LIBRARY_MORE, group.rows.length - limit)} more
              </button>
              <span className="lib-dim">
                Showing {limit} of {group.rows.length}
              </span>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  )
}

export function LibraryFavoritesSection({
  favorites,
  state,
  set,
  now,
  api,
  choices,
  reload,
  go,
  open,
}: {
  favorites: { row: LibraryRow; group: LibraryGroup }[]
  state: LibraryState
  set: (patch: Partial<LibraryState>) => void
  now: number
  api: Api
  choices: LibraryProject[]
  reload: () => void
  go: (route: Route) => void
  open: (row: LibraryRow, location: string) => void
}) {
  return (
    <section className="lib-favorites" aria-label="Favorites">
      <div className="lib-favorites-head">
        <h2 id="library-favorites-heading" tabIndex={-1}>
          Favorites
        </h2>
        <span>Only you</span>
      </div>
      <LibraryList
        items={favorites.slice(0, state.favoriteShown)}
        location="favorites"
        favorite
        state={state}
        set={set}
        now={now}
        api={api}
        choices={choices}
        reload={reload}
        go={go}
        open={open}
      />
      {favorites.length > state.favoriteShown ? (
        <div className="lib-more-row">
          <button
            type="button"
            className="q-btn sm"
            onClick={() => set({ favoriteShown: state.favoriteShown + LIBRARY_MORE })}
          >
            Show {Math.min(LIBRARY_MORE, favorites.length - state.favoriteShown)} more favorites
          </button>
        </div>
      ) : null}
    </section>
  )
}
