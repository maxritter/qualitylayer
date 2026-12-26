// Settings › General › New tasks › Repository overrides: the repositories that follow the computer's
// default as one count, then only the pinned ones, a page of six at a time (a filter once there is
// more than a page). A pin holds its factory when the default changes, even a pin equal to today's
// default; Follow default removes it (saved as null). Add override opens the chooser
// (AddOverrideDialog). Other repositories' choices and running tasks are never touched.

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  FolderGit2Icon,
  PlusIcon,
  SearchIcon,
} from "lucide-react"
import { type RefObject, useEffect, useRef, useState } from "react"
import type { Project } from "../api.ts"
import { useProjectLooks } from "../sidebar/look-context.tsx"
import { type ProjectFacts, projectFacts } from "../sidebar/project-model.ts"
import { AddOverrideDialog } from "./AddOverrideDialog.tsx"
import { type FactoryCatalog, persist, type SaveSetting } from "./default-factory-parts.tsx"
import { PinRow } from "./RepositoryPinRow.tsx"
import { SettingRow } from "./Rows.tsx"
import { type Pins, usePins } from "./use-repository-pins.ts"

export const OVERRIDES_PAGE = 6

/** How many repositories follow the computer's default, in words. */
function followingSummary(
  projects: readonly Project[] | null,
  following: number,
  globalName: string,
): string {
  if (projects === null) return "Reading your repositories…"
  if (projects.length === 0) return "No repositories yet."
  if (following === 0) return "Every repository has its own default."
  return `${following} ${following === 1 ? "repository follows" : "repositories follow"} ${globalName}.`
}

/** The names more than one repository has. */
function sharedLabels(labels: readonly string[]): Set<string> {
  return new Set(labels.filter((label, at) => labels.indexOf(label) !== at))
}

function matchesFilter(facts: ProjectFacts, filter: string): boolean {
  const typed = filter.trim().toLowerCase()
  if (typed === "") return true
  return [facts.label, facts.folder].some((text) => text.toLowerCase().includes(typed))
}

function OverridesFilter({
  filter,
  onFilter,
}: {
  filter: string
  onFilter: (filter: string) => void
}) {
  return (
    <div className="q-dfo-filter">
      <label className="pj-find">
        <SearchIcon className="size-[13px] shrink-0" aria-hidden="true" />
        <input
          type="search"
          value={filter}
          placeholder="Filter overrides"
          aria-label="Filter overrides"
          autoComplete="off"
          onChange={(event) => onFilter(event.target.value)}
        />
      </label>
    </div>
  )
}

function OverridePages({
  at,
  pages,
  total,
  onPage,
}: {
  at: number
  pages: number
  total: number
  onPage: (page: number) => void
}) {
  return (
    <nav className="q-dfo-pages" aria-label="Override pages">
      <span>
        {at * OVERRIDES_PAGE + 1}–{Math.min((at + 1) * OVERRIDES_PAGE, total)} of {total}
      </span>
      <button
        type="button"
        className="q-btn sm"
        aria-label="Previous page"
        title="Previous page"
        disabled={at === 0}
        onClick={() => onPage(at - 1)}
      >
        <ChevronLeftIcon className="size-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        className="q-btn sm"
        aria-label="Next page"
        title="Next page"
        disabled={at + 1 >= pages}
        onClick={() => onPage(at + 1)}
      >
        <ChevronRightIcon className="size-3.5" aria-hidden="true" />
      </button>
    </nav>
  )
}

/** Reads each pinned repository's own factory list, once per set of pins. */
function useReadPinned({ read }: FactoryCatalog, pinned: readonly Project[]) {
  const pinnedIds = pinned.map((project) => project.id).join("\n")
  useEffect(() => {
    for (const id of pinnedIds.split("\n")) if (id !== "") read(id)
  }, [pinnedIds, read])
}

/**
 * Focus goes back to Add override; once every repository is pinned it is disabled, so focus lands
 * on the new row's picker instead.
 */
function focusNewPin(projectId: string, add: RefObject<HTMLButtonElement | null>) {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (add.current?.disabled !== true) return
      document
        .querySelector<HTMLElement>(`[data-testid="default-factory-repo-${projectId}"] button`)
        ?.focus()
    }),
  )
}

export function RepositoryOverrides({
  catalog,
  overrides,
  globalId,
  globalName,
  onChange,
}: {
  catalog: FactoryCatalog
  overrides: Pins
  globalId: string
  globalName: string
  onChange: SaveSetting
}) {
  const looks = useProjectLooks()
  const { pins, apply } = usePins(overrides)
  const [filter, setFilter] = useState("")
  const [page, setPage] = useState(0)
  const [dialog, setDialog] = useState(0)
  const [open, setOpen] = useState(false)
  const count = useRef<HTMLSpanElement>(null)
  const add = useRef<HTMLButtonElement>(null)
  const projects = catalog.projects
  const repositories = projects ?? []
  const facts = (project: Project) => projectFacts(project, looks)
  const isPinned = (project: Project) => pins[project.id] !== undefined
  const pinned = repositories.filter(isPinned)
  const following = repositories.filter((project) => !isPinned(project))
  // Two repositories with one name show their folders, so each row says which it is.
  const twice = sharedLabels(repositories.map((project) => facts(project).label))

  useReadPinned(catalog, pinned)

  const matches = pinned.filter((project) => matchesFilter(facts(project), filter))
  const pages = Math.max(1, Math.ceil(matches.length / OVERRIDES_PAGE))
  const at = Math.min(page, pages - 1)
  const shown = matches.slice(at * OVERRIDES_PAGE, (at + 1) * OVERRIDES_PAGE)

  const saved = (projectId: string, value: string | null) => {
    apply(projectId, value)
    // After Follow default the row is gone: focus lands on the count, which now includes it.
    if (value === null)
      requestAnimationFrame(() => requestAnimationFrame(() => count.current?.focus()))
  }
  const added = (projectId: string, factoryId: string) => {
    apply(projectId, factoryId)
    setFilter("")
    const order = repositories.filter((project) => project.id === projectId || isPinned(project))
    setPage(Math.floor(order.findIndex((project) => project.id === projectId) / OVERRIDES_PAGE))
    setOpen(false)
    focusNewPin(projectId, add)
  }

  return (
    <div className="q-dfo" data-testid="repository-overrides">
      <SettingRow
        icon={<FolderGit2Icon className="size-[15px]" />}
        label="Repository overrides"
        hint={
          <span ref={count} tabIndex={-1} aria-live="polite" data-testid="overrides-count">
            {followingSummary(projects, following.length, globalName)}
          </span>
        }
      >
        <button
          ref={add}
          type="button"
          className="q-btn sm"
          disabled={following.length === 0}
          onClick={() => {
            setDialog((n) => n + 1)
            setOpen(true)
          }}
        >
          <PlusIcon className="size-3.5" aria-hidden="true" />
          Add override
        </button>
      </SettingRow>
      {pinned.length > OVERRIDES_PAGE ? (
        <OverridesFilter
          filter={filter}
          onFilter={(next) => {
            setFilter(next)
            setPage(0)
          }}
        />
      ) : null}
      {shown.length > 0 ? (
        <ul className="q-dfo-list" aria-label="Repository overrides">
          {shown.map((project) => (
            <PinRow
              key={project.id}
              project={project}
              facts={facts(project)}
              saved={pins[project.id] as string}
              catalog={catalog}
              globalId={globalId}
              showPath={twice.has(facts(project).label)}
              onChange={onChange}
              onSaved={saved}
            />
          ))}
        </ul>
      ) : null}
      {pinned.length > 0 && matches.length === 0 ? (
        <p className="q-dfo-empty">No overrides match “{filter.trim()}”.</p>
      ) : null}
      {pages > 1 ? (
        <OverridePages at={at} pages={pages} total={matches.length} onPage={setPage} />
      ) : null}
      <AddOverrideDialog
        key={dialog}
        open={open}
        onOpenChange={setOpen}
        finalFocus={add}
        candidates={following}
        factsOf={facts}
        catalog={catalog}
        globalId={globalId}
        onSave={async (projectId, factoryId) => {
          const refused = await persist(onChange, {
            defaultFactory: { projects: { [projectId]: factoryId } },
          })
          if (refused === null) added(projectId, factoryId)
          return refused
        }}
      />
    </div>
  )
}
