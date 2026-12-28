// What the Artifacts page shows, worked out from the overview, the person's looks and the page's state.

import { useMemo } from "react"
import type { ArtifactsOverview } from "../../core/artifact/format.ts"
import type { ProjectLooks } from "../../core/project-look.ts"
import type { Project, TaskSummary } from "../api.ts"
import {
  knownProjects,
  orderProjects,
  type ProjectFacts,
  projectFacts,
} from "../sidebar/project-model.ts"
import type { LibraryProject } from "./LibraryActions.tsx"
import type { LibraryState } from "./library-state.ts"
import {
  type DeletedRow,
  deletedRows,
  type LibraryGroup,
  libraryCounts,
  libraryGroups,
} from "./model.ts"

export type LibrarySource = {
  data: ArtifactsOverview | null
  projects: Project[]
  tasks: TaskSummary[]
  looks: ProjectLooks
}

/** How many artifacts the shown projects hold: active, archived and recently deleted. */
export type LibraryTotals = { library: number; archived: number; deleted: number }

/** A project hidden while the page showed only that one: the page shows all of them again. */
export const shownScope = (project: string, looks: ProjectLooks): string =>
  looks.projects[project]?.hidden === true ? "" : project

/** The one order both lists save, and the hidden projects the fold brings back. */
function useProjectPlaces({ projects, tasks, looks }: LibrarySource) {
  return useMemo(() => {
    const all = orderProjects(knownProjects(projects, tasks), tasks, looks)
    const hidden: ProjectFacts[] = all
      .filter(({ id }) => looks.projects[id]?.hidden === true)
      .map((project) => projectFacts(project, looks))
    return { order: all.map(({ id }) => id), hidden }
  }, [projects, tasks, looks])
}

/** What does not change with the search, the sort or the open view. */
function useWholeLibrary({ data, projects, tasks, looks }: LibrarySource) {
  return useMemo(() => {
    const none: LibraryTotals = { library: 0, archived: 0, deleted: 0 }
    if (data === null) return { counts: none, choices: [], blank: false }
    const base = { overview: data, projects, tasks, looks, query: "", project: "" }
    const counts = { ...libraryCounts(data, looks), deleted: deletedRows(base).length }
    const choices: LibraryProject[] = libraryGroups({
      ...base,
      view: "library",
      sort: "changed",
    }).map(({ facts }) => ({ id: facts.id, label: facts.label }))
    // A hidden project's artifacts are still there to find, so the page is not blank.
    const anywhere = libraryCounts(data, { ...looks, projects: {} }).library
    return { counts, choices, blank: anywhere === 0 }
  }, [data, projects, tasks, looks])
}

export function useLibraryDerived(source: LibrarySource, state: LibraryState) {
  const { data, projects, tasks, looks } = source
  const query = state.query.trim()
  const { view, project, sort, pinned } = state
  const groups = useMemo<LibraryGroup[]>(
    () =>
      data === null
        ? []
        : libraryGroups({
            overview: data,
            projects,
            tasks,
            looks,
            view,
            query,
            project,
            sort,
            keep: new Set(pinned),
          }),
    [data, projects, tasks, looks, view, query, project, sort, pinned],
  )
  const deleted = useMemo<DeletedRow[]>(
    () =>
      data === null || view !== "archived"
        ? []
        : deletedRows({ overview: data, projects, tasks, looks, query, project }),
    [data, projects, tasks, looks, view, query, project],
  )
  const whole = useWholeLibrary(source)
  return {
    query,
    groups,
    deleted,
    ...whole,
    blank: whole.blank && view === "library",
    ...useProjectPlaces(source),
  }
}
