// Project group sections, empty states, and favorites section for ArtifactsPage.

import {
  ArchiveIcon,
  ChevronRightIcon,
  GitBranchIcon,
  LayersIcon,
  PlusIcon,
  ShapesIcon,
  XIcon,
} from "lucide-react"
import type { Api } from "../api.ts"
import { agoPhrase, type Route } from "../hooks.ts"
import { PageEmpty, PageNoMatch } from "../kit/PageHead.tsx"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import type { LibraryProject } from "./LibraryActions.tsx"
import { OpenSharedButton } from "./LibraryHeader.tsx"
import { LibraryList } from "./LibraryRow.tsx"
import type { LibraryState } from "./library-state.ts"
import { LIBRARY_MORE, type LibraryGroup, type LibraryRow, type LibraryView } from "./model.ts"

const words = (n: number) => `${n} ${n === 1 ? "artifact" : "artifacts"}`

/** A group's count as a mark and a number; its sentence is the tooltip and the accessible name. */
function Count({
  n,
  tip,
  icon: Icon = ShapesIcon,
  tone,
}: {
  n: number | string
  tip: string
  icon?: typeof ShapesIcon
  tone?: "quiet" | "you"
}) {
  return (
    <span
      className={tone === "you" ? "lib-pc lib-pb you" : "lib-pc"}
      data-tone={tone}
      role="img"
      aria-label={tip}
      title={tip}
    >
      <Icon aria-hidden="true" className="size-3" />
      {n}
    </span>
  )
}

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

function GroupCounts({ group, query }: { group: LibraryGroup; query: string }) {
  if (query !== "")
    return (
      <Count
        n={`${group.rows.length} of ${group.total}`}
        tip={`${group.rows.length} of ${words(group.total)} match`}
      />
    )
  const conflictWord = group.conflicts === 1 ? "conflict" : "conflicts"
  return (
    <>
      <Count n={group.total} tip={words(group.total)} />
      {group.busy > 0 ? (
        <Count
          n={group.busy}
          tip={`${group.busy} being changed`}
          icon={GitBranchIcon}
          tone="quiet"
        />
      ) : null}
      {group.conflicts > 0 ? (
        <Count
          n={`${group.conflicts} ${conflictWord}`}
          tip={`${group.conflicts} page ${conflictWord}`}
          icon={GitBranchIcon}
          tone="you"
        />
      ) : null}
    </>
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
}) {
  return (
    <section
      className="lib-prj"
      data-project={group.facts.id}
      data-testid="artifacts-group"
      aria-label={group.facts.label}
    >
      <h2 className="lib-ph">
        {group.total > 0 ? (
          <button type="button" className="lib-pt" aria-expanded={!folded} onClick={onToggle}>
            <ChevronRightIcon aria-hidden="true" className="lib-chev size-[14px]" />
            <ProjectTile letters={group.facts.letters} color={group.facts.color} />
            <span className="lib-pn">{group.facts.label}</span>
            <GroupCounts group={group} query={query} />
          </button>
        ) : (
          <span className="lib-pt off">
            <LayersIcon aria-hidden="true" className="lib-chev size-[14px]" />
            <ProjectTile letters={group.facts.letters} color={group.facts.color} />
            <span className="lib-pn">{group.facts.label}</span>
            <span className="lib-pc">no artifacts yet</span>
          </span>
        )}
        {group.updated > 0 && state.view === "library" ? (
          <span className="lib-plast">changed {agoPhrase(group.updated, now)}</span>
        ) : null}
        {state.view === "library" ? (
          <button
            type="button"
            className="lib-plus"
            aria-label={`New artifact in ${group.facts.label}`}
            title={`New artifact in ${group.facts.label}`}
            onClick={onNew}
          >
            <PlusIcon aria-hidden="true" className="size-[14px]" />
          </button>
        ) : null}
      </h2>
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
