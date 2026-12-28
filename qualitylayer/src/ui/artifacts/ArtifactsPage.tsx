// The Artifacts place is the Library: every project's reusable artifacts, grouped by project in the
// sidebar's order, folded when there are many. The order and the hidden projects are the task list's
// own: a project moves by drag or ⌥↑/⌥↓ here too, and hides from its menu. Search reads names, folders,
// what an artifact shows, its pages and its project, in the hidden projects as well; the project picker
// sits beside the title, and one View menu sorts, draws and opens the archive. Rows are one line, a preview opens on demand, and each project shows 8 rows, then 25
// more at a time. A task's working drafts stay in that task's Files; a row only says which task is
// changing the artifact and opens that draft. Folds, search, filter, sort, rows shown, the open
// preview and the scroll position survive opening an artifact and coming back. Archived ends with a
// folded Recently deleted, where a deleted artifact opens on its Restore or is restored at once.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { type ArtifactsOverview, lastingDoc } from "../../core/artifact/format.ts"
import type { Config } from "../../core/config-values.ts"
import type { LookPatch, ProjectLooks } from "../../core/project-look.ts"
import type {
  Api,
  KeepResult,
  NewArtifactRequest,
  Project,
  SubagentModels,
  TaskSummary,
} from "../api.ts"
import type { OpenSharedAsk } from "../app-workspace.ts"
import type { ArtifactFeedbackApi } from "../artifact/feedback-api.ts"
import { type Query, type Route, useNow } from "../hooks.ts"
import { LoadingState } from "../kit/LoadingState.tsx"
import { useFileDrop } from "../open-shared/use-file-drop.ts"
import { useOptionalRuns } from "../run-context.tsx"
import { HiddenProjectsList } from "../sidebar/ProjectListParts.tsx"
import { FavoriteFeedback } from "./FavoriteButton.tsx"
import { favoriteRows, rowFavoriteKey, useArtifactFavorites } from "./favorites.ts"
import { RecentlyDeleted } from "./LibraryDeleted.tsx"
import { LibraryBlank, LibraryEmptyState, LibraryFavoritesSection } from "./LibraryGroupSection.tsx"
import { LibraryHeader } from "./LibraryHeader.tsx"
import { LibraryProjects, type LibraryProjectsProps } from "./LibraryProjects.tsx"
import { shownScope, useLibraryDerived } from "./library-derived.ts"
import { libraryFolds } from "./library-folds.ts"
import {
  getKeptLibraryState,
  restoreLibraryFocus,
  saveLibraryScroll,
  useLibraryState,
} from "./library-state.ts"
import { type DeletedRow, LIBRARY_MORE, type LibraryGroup, type LibraryRow } from "./model.ts"
import { NewArtifactDialog } from "./NewArtifactDialog.tsx"

export { resetLibraryState } from "./library-state.ts"

type Props = {
  api: Api
  overview: Query<ArtifactsOverview | null>
  projects: Project[]
  tasks: TaskSummary[]
  looks: ProjectLooks
  go: (route: Route) => void
  config?: Config
  installed?: readonly SubagentModels[] | null
  contextApi?: Pick<ArtifactFeedbackApi, "context">
  /** A change of one project's hidden flag, saved for the task list too. Absent: no project menu. */
  onLook?: (projectId: string, patch: LookPatch) => void
  /** The new order of all projects, saved for the task list too. Absent: no drag, no move. */
  onOrder?: (ids: string[]) => void
  /** Opens what somebody shared: from the button, or a file dropped anywhere on the page. */
  onOpenShared?: (button: HTMLElement | null, ask: OpenSharedAsk) => void
}

/** A file dropped on the page opens in Open shared, in the project the page shows. */
function useSharedDrop(onOpenShared: Props["onOpenShared"], project: string) {
  const { over, drop } = useFileDrop((file) => onOpenShared?.(null, { project, start: { file } }))
  return onOpenShared === undefined ? {} : { ...drop, "data-drop": over || undefined }
}

const folderApiFor = (api: Api) =>
  api.projectFolder && api.chooseProjectFolder
    ? {
        projectFolder: api.projectFolder,
        chooseProjectFolder: api.chooseProjectFolder,
        pickProjectFolder: api.pickProjectFolder,
      }
    : undefined

function openRowRoute(row: LibraryRow, go: (route: Route) => void) {
  if (row.kind === "lasting") {
    go({
      view: "artifact",
      project: row.owner,
      file: row.artifact.pages[0]?.file ?? lastingDoc(row.artifact.name, row.artifact.entry),
    })
  } else if (row.kind === "personal") {
    go({ view: "artifact", project: row.owner, file: row.artifact.file })
  }
}

/** The list while it opens, or when it did not. */
function LibraryLoading({ overview, go }: Pick<Props, "overview" | "go">) {
  const home = () => go({ view: "home" })
  return (
    <LoadingState
      kind="library"
      what="Opening Artifacts"
      error={overview.error}
      failedTitle="The Artifacts list didn't open"
      onRetry={overview.reload}
      back={{ label: "Home", onClick: home }}
      slowNote={
        <>
          A large library takes a moment. You can keep working:{" "}
          <button type="button" className="q-link" onClick={home}>
            Home
          </button>
        </>
      }
    />
  )
}

/** The projects, or what the page says when there are none to show. */
function LibraryMain({
  blank,
  nothing,
  onOpenShared,
  onClearQuery,
  ...projects
}: LibraryProjectsProps & {
  blank: boolean
  /** Neither an artifact nor a deleted one fits the view and the search. */
  nothing: boolean
  onOpenShared: ((button: HTMLElement) => void) | undefined
  onClearQuery: () => void
}) {
  const { state, query, onNew } = projects
  if (blank) return <LibraryBlank onNew={() => onNew(state.project)} onOpenShared={onOpenShared} />
  if (nothing)
    return <LibraryEmptyState query={query} view={state.view} onClearQuery={onClearQuery} />
  return <LibraryProjects {...projects} />
}

/** How many different artifacts the groups list: one listed in two projects counts once. */
const differentArtifacts = (groups: LibraryGroup[]) =>
  new Set(
    groups.flatMap((group) =>
      group.rows.map((row) => (row.kind === "broken" ? row.key : rowFavoriteKey(row))),
    ),
  ).size

/**
 * Where the list was scrolled to and which row was open, on the way back from an artifact. The list
 * first shows what it knew before; when the fresh read takes the focused row away (it was restored or
 * deleted on its own page), the focus moves on instead of getting lost.
 */
function useLibraryReturn(
  body: React.RefObject<HTMLDivElement | null>,
  data: ArtifactsOverview | null,
) {
  useLayoutEffect(() => {
    const saved = getKeptLibraryState()
    if (body.current && saved.scroll > 0) body.current.scrollTop = saved.scroll
  }, [body])
  const focused = useRef<HTMLElement | null | undefined>(undefined)
  useEffect(() => {
    if (data === null) return
    const lost = focused.current?.isConnected === false && document.activeElement === document.body
    if (focused.current === undefined || lost) focused.current = restoreLibraryFocus(body.current)
  }, [body, data])
}

export function ArtifactsPage({
  api,
  overview,
  projects,
  tasks,
  looks,
  go,
  config,
  installed,
  contextApi,
  onLook,
  onOrder,
  onOpenShared,
}: Props) {
  const runs = useOptionalRuns()
  const [kept, set] = useLibraryState()
  const state = { ...kept, project: shownScope(kept.project, looks) }
  const [hiddenOpen, setHiddenOpen] = useState(false)
  const savedFavorites = useArtifactFavorites()
  const [making, setMaking] = useState<string | null>(null)
  const body = useRef<HTMLDivElement | null>(null)
  const now = useNow(true, 60_000)
  const data = overview.data
  const library = useLibraryDerived({ data, projects, tasks, looks }, state)
  const { query, groups, counts, deleted, choices, blank } = library
  const favorites = useMemo(
    () => favoriteRows(savedFavorites.ids, groups),
    [savedFavorites.ids, groups],
  )
  const folds = libraryFolds({ state, set, groups, query, libraryCount: counts.library })
  useLibraryReturn(body, data)

  const open = (row: LibraryRow, location: string) => {
    set({ focus: row.key, focusArea: location, scroll: body.current?.scrollTop ?? 0 })
    openRowRoute(row, go)
  }
  const openDeleted = (row: DeletedRow) => {
    if ("file" in row.artifact) return
    set({ focus: `deleted:${row.key}`, scroll: body.current?.scrollTop ?? 0 })
    go({
      view: "artifact",
      project: row.owner,
      file: row.artifact.pages[0]?.file ?? lastingDoc(row.artifact.name, row.artifact.entry),
    })
  }
  const create = async (project: string, request: NewArtifactRequest): Promise<KeepResult> => {
    const made = await api.newArtifact(project, request)
    overview.reload()
    return made
  }
  const openCreated = (project: string, made: KeepResult) => {
    setMaking(null)
    go({ view: "artifact", project, file: lastingDoc(made.name, "index.html") })
  }

  const dropped = useSharedDrop(onOpenShared, state.project)
  const openShared = onOpenShared
    ? (button: HTMLElement) => onOpenShared(button, { project: state.project })
    : undefined
  const reorder = onOrder && folds.keeping(onOrder)

  return (
    <main className="ds-page lib" data-testid="artifacts-page" aria-label="Artifacts" {...dropped}>
      <LibraryHeader
        hasData={data !== null}
        blank={blank}
        resultCount={differentArtifacts(groups) + deleted.length}
        counts={counts}
        query={query}
        state={state}
        set={set}
        setQuery={folds.setQuery}
        choices={choices}
        onNew={() => setMaking(state.project)}
        onOpenShared={openShared}
      />
      <div
        className="ds-body lib-body"
        data-scroll-root
        ref={body}
        onScroll={(e) => saveLibraryScroll(e.currentTarget.scrollTop)}
      >
        <FavoriteFeedback />
        {state.view === "library" && favorites.length > 0 ? (
          <LibraryFavoritesSection
            favorites={favorites}
            state={state}
            set={set}
            now={now}
            api={api}
            choices={choices}
            reload={overview.reload}
            go={go}
            open={open}
          />
        ) : null}
        {data === null ? (
          <LibraryLoading overview={overview} go={go} />
        ) : (
          <LibraryMain
            blank={blank}
            nothing={groups.length + deleted.length === 0}
            onOpenShared={openShared}
            onClearQuery={() => folds.setQuery("")}
            groups={groups}
            order={library.order}
            onOrder={reorder}
            onLook={onLook}
            folds={folds}
            query={query}
            state={state}
            set={set}
            now={now}
            api={api}
            choices={choices}
            reload={overview.reload}
            go={go}
            open={open}
            onNew={setMaking}
          />
        )}
        {deleted.length > 0 ? (
          <RecentlyDeleted
            rows={deleted}
            open={state.deletedOpen || query !== ""}
            onToggle={() => set({ deletedOpen: !(state.deletedOpen || query !== "") })}
            shown={state.deletedShown}
            onMore={() => set({ deletedShown: state.deletedShown + LIBRARY_MORE })}
            now={now}
            api={api}
            reload={overview.reload}
            onOpen={openDeleted}
          />
        ) : null}
        {data !== null && state.project === "" ? (
          <HiddenProjectsList
            hidden={library.hidden}
            open={hiddenOpen}
            onToggle={() => setHiddenOpen((was) => !was)}
            onLook={onLook}
          />
        ) : null}
      </div>
      {making !== null ? (
        <NewArtifactDialog
          projects={projects}
          initialProject={making}
          config={config}
          installed={installed}
          contextApi={contextApi}
          folderApi={folderApiFor(api)}
          canChoose={runs?.support?.canConfigure === true}
          onCreate={create}
          onOpen={openCreated}
          onClose={() => setMaking(null)}
        />
      ) : null}
    </main>
  )
}
