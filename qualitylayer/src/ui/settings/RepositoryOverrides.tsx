// Settings › General › New tasks › Repository overrides: the repositories that follow the computer's
// default as one count, then only the pinned ones, a page of six at a time (a filter once there is
// more than a page). A pin holds its factory when the default changes, even a pin equal to today's
// default; Follow default removes it (saved as null). Add override opens the chooser
// (AddOverrideDialog). Other repositories' choices and running tasks are never touched.

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CornerLeftUpIcon,
  FolderGit2Icon,
  PlusIcon,
  SearchIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import type { Project } from "../api.ts"
import { useProjectLooks } from "../sidebar/look-context.tsx"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import { type ProjectFacts, projectFacts } from "../sidebar/project-model.ts"
import { AddOverrideDialog } from "./AddOverrideDialog.tsx"
import {
  type FactoryCatalog,
  persist,
  pickOptions,
  RowProblem,
  type SaveSetting,
  useSavedChoice,
} from "./default-factory-parts.tsx"
import { Pick, SettingRow } from "./Rows.tsx"

export const OVERRIDES_PAGE = 6

type Pins = Record<string, string>

/**
 * The saved pins with the ones this page saved since, until the App's settings catch up: a page
 * whose parent does not reread the settings still shows what it saved.
 */
function usePins(saved: Pins) {
  const key = JSON.stringify(saved)
  const keyRef = useRef(key)
  keyRef.current = key
  const [local, setLocal] = useState<{ base: string; patch: Record<string, string | null> }>({
    base: key,
    patch: {},
  })
  const patch = local.base === key ? local.patch : {}
  const pins: Pins = { ...saved }
  for (const [id, value] of Object.entries(patch)) {
    if (value === null) delete pins[id]
    else pins[id] = value
  }
  const apply = (id: string, value: string | null) =>
    setLocal((current) => ({
      base: keyRef.current,
      patch: { ...(current.base === keyRef.current ? current.patch : {}), [id]: value },
    }))
  return { pins, apply }
}

/** A repository as a list shows it: its tile and name, and its folder when another shares the name. */
export function RepoName({ facts, path }: { facts: ProjectFacts; path?: boolean }) {
  return (
    <span className="q-dfo-who">
      <span className="q-dft-repo" title={facts.folder || facts.label}>
        <ProjectTile letters={facts.letters} color={facts.color} size="row" />
        <span className="q-dft-name">{facts.label}</span>
      </span>
      {path && facts.folder ? (
        // The end of a path tells checkouts apart: a long one is cut at its start.
        <small className="q-dfo-path" title={facts.folder}>
          <bdi>{facts.folder}</bdi>
        </small>
      ) : null}
    </span>
  )
}

function PinRow({
  project,
  facts,
  saved,
  catalog,
  globalId,
  showPath,
  onChange,
  onSaved,
}: {
  project: Project
  facts: ProjectFacts
  saved: string
  catalog: FactoryCatalog
  globalId: string
  showPath: boolean
  onChange: SaveSetting
  onSaved: (projectId: string, value: string | null) => void
}) {
  const choice = useSavedChoice(saved)
  const [busy, setBusy] = useState(false)
  const options = catalog.optionsFor(project.id, choice.shown)
  const current = options.find((option) => option.id === choice.shown)
  const write = async (next: string | null) => {
    setBusy(true)
    const patch = { defaultFactory: { projects: { [project.id]: next } } }
    const refused =
      next === null
        ? await persist(onChange, patch).then((answer) => {
            if (answer !== null) choice.setError(answer)
            return answer
          })
        : await choice.choose(next, () => persist(onChange, patch))
    setBusy(false)
    if (refused === null) onSaved(project.id, next)
  }
  return (
    <li className="q-dfo-item" data-testid={`default-factory-repo-${project.id}`}>
      <span className="q-dfo-cell">
        <RepoName facts={facts} path={showPath} />
        {current?.origin === "missing" ? (
          <span className="q-dfo-note" data-tone="missing">
            <TriangleAlertIcon className="size-3" aria-hidden="true" />
            Factory unavailable
          </span>
        ) : choice.shown === globalId ? (
          <span className="q-dfo-note">Same as the default, kept if it changes</span>
        ) : null}
      </span>
      <Pick
        label={`Default factory for ${facts.label}`}
        value={choice.shown}
        options={pickOptions(options, globalId)}
        disabled={busy}
        onChange={(next) => void write(next)}
      />
      <button
        type="button"
        className="q-link q-dfo-follow"
        disabled={busy}
        aria-label={`Follow default for ${facts.label}`}
        onClick={() => void write(null)}
      >
        <CornerLeftUpIcon className="size-3.5" aria-hidden="true" />
        Follow default
      </button>
      {choice.error !== null ? (
        <span className="q-dfo-error">
          <RowProblem text={choice.error} testId={`default-factory-error-${project.id}`} />
        </span>
      ) : null}
    </li>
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
  const facts = (project: Project) => projectFacts(project, looks)
  const pinned = (projects ?? []).filter((project) => pins[project.id] !== undefined)
  const following = (projects ?? []).filter((project) => pins[project.id] === undefined)
  // Two repositories with one name show their folders, so each row says which it is.
  const labels = (projects ?? []).map((project) => facts(project).label)
  const twice = new Set(labels.filter((label, at) => labels.indexOf(label) !== at))

  const { read } = catalog
  const pinnedIds = pinned.map((project) => project.id).join("\n")
  useEffect(() => {
    for (const id of pinnedIds.split("\n")) if (id !== "") read(id)
  }, [pinnedIds, read])

  const typed = filter.trim().toLowerCase()
  const matches = pinned.filter(
    (project) =>
      typed === "" ||
      [facts(project).label, facts(project).folder].some((text) =>
        text.toLowerCase().includes(typed),
      ),
  )
  const pages = Math.max(1, Math.ceil(matches.length / OVERRIDES_PAGE))
  const at = Math.min(page, pages - 1)
  const shown = matches.slice(at * OVERRIDES_PAGE, (at + 1) * OVERRIDES_PAGE)

  const summary =
    projects === null
      ? "Reading your repositories…"
      : projects.length === 0
        ? "No repositories yet."
        : following.length === 0
          ? "Every repository has its own default."
          : `${following.length} ${following.length === 1 ? "repository follows" : "repositories follow"} ${globalName}.`

  const saved = (projectId: string, value: string | null) => {
    apply(projectId, value)
    // After Follow default the row is gone: focus lands on the count, which now includes it.
    if (value === null)
      requestAnimationFrame(() => requestAnimationFrame(() => count.current?.focus()))
  }
  const added = (projectId: string, factoryId: string) => {
    apply(projectId, factoryId)
    setFilter("")
    const order = (projects ?? []).filter(
      (project) => project.id === projectId || pins[project.id] !== undefined,
    )
    setPage(Math.floor(order.findIndex((project) => project.id === projectId) / OVERRIDES_PAGE))
    setOpen(false)
    // Focus goes back to Add override; once every repository is pinned it is disabled, so focus
    // lands on the new row's picker instead.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (add.current?.disabled !== true) return
        document
          .querySelector<HTMLElement>(`[data-testid="default-factory-repo-${projectId}"] button`)
          ?.focus()
      }),
    )
  }

  return (
    <div className="q-dfo" data-testid="repository-overrides">
      <SettingRow
        icon={<FolderGit2Icon className="size-[15px]" />}
        label="Repository overrides"
        hint={
          <span ref={count} tabIndex={-1} aria-live="polite" data-testid="overrides-count">
            {summary}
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
        <div className="q-dfo-filter">
          <label className="pj-find">
            <SearchIcon className="size-[13px] shrink-0" aria-hidden="true" />
            <input
              type="search"
              value={filter}
              placeholder="Filter overrides"
              aria-label="Filter overrides"
              autoComplete="off"
              onChange={(event) => {
                setFilter(event.target.value)
                setPage(0)
              }}
            />
          </label>
        </div>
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
        <nav className="q-dfo-pages" aria-label="Override pages">
          <span>
            {at * OVERRIDES_PAGE + 1}–{Math.min((at + 1) * OVERRIDES_PAGE, matches.length)} of{" "}
            {matches.length}
          </span>
          <button
            type="button"
            className="q-btn sm"
            aria-label="Previous page"
            title="Previous page"
            disabled={at === 0}
            onClick={() => setPage(at - 1)}
          >
            <ChevronLeftIcon className="size-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="q-btn sm"
            aria-label="Next page"
            title="Next page"
            disabled={at + 1 >= pages}
            onClick={() => setPage(at + 1)}
          >
            <ChevronRightIcon className="size-3.5" aria-hidden="true" />
          </button>
        </nav>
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
