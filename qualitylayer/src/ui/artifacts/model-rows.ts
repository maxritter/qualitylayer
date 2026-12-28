// Row sorting, search text, conflict checks, and visible project lookup for the Artifacts Library model.

import {
  type Artifact,
  type ArtifactsOverview,
  isFrozenSelection,
  type LastingArtifact,
  type ProjectArtifacts,
} from "../../core/artifact/format.ts"
import type { ProjectLooks } from "../../core/project-look.ts"
import type { Project, TaskSummary } from "../api.ts"
import {
  knownProjects,
  orderProjects,
  type ProjectFacts,
  projectFacts,
} from "../sidebar/project-model.ts"
import type { LibraryRow, LibrarySort } from "./model-library.ts"

export const lastingTime = (artifact: LastingArtifact) =>
  Math.max(artifact.lastChange?.at ?? 0, artifact.updated)

/** Pages two or more open tasks change at once: they will meet at Verify. */
export function conflictPages(artifact: LastingArtifact): string[] {
  const seen = new Map<string, number>()
  for (const c of artifact.changing)
    for (const page of c.pages) seen.set(page, (seen.get(page) ?? 0) + 1)
  return [...seen].filter(([, n]) => n > 1).map(([page]) => page)
}

/** What a search reads: name, folder, what it shows, its pages and its project. */
export function rowText(row: LibraryRow, project: string): string {
  if (row.kind === "broken") return `${row.artifact.name} ${project}`
  if (row.kind === "personal")
    return `${row.artifact.title} ${row.artifact.name} ${row.artifact.purpose} ${project}`
  const d = row.artifact
  return `${d.title} ${d.name} ${d.purpose} ${d.pages.map((p) => `${p.title} ${p.page}`).join(" ")} ${project}`
}

export function sortRows(rows: LibraryRow[], sort: LibrarySort): LibraryRow[] {
  const title = (r: LibraryRow) => ("title" in r.artifact ? r.artifact.title : r.artifact.name)
  const time = (r: LibraryRow) =>
    r.kind === "lasting" ? lastingTime(r.artifact) : r.kind === "personal" ? r.artifact.updated : 0
  const pages = (r: LibraryRow) =>
    r.kind === "lasting" ? r.artifact.pages.length : r.kind === "personal" ? 1 : 0
  const busy = (r: LibraryRow) => (r.kind === "lasting" ? r.artifact.changing.length : 0)
  const by: Record<LibrarySort, (a: LibraryRow, b: LibraryRow) => number> = {
    changed: (a, b) => time(b) - time(a),
    name: (a, b) => title(a).localeCompare(title(b)),
    pages: (a, b) => pages(b) - pages(a) || time(b) - time(a),
    busy: (a, b) => busy(b) - busy(a) || time(b) - time(a),
  }
  return [...rows].sort(by[sort])
}

export type VisibleProjectEntry = {
  ref: { id: string; name: string }
  data: ProjectArtifacts
  facts: ProjectFacts
  byId: ReadonlyMap<string, ProjectArtifacts>
  /** The person hid this project; a search still finds what it holds. */
  hidden: boolean
}

/**
 * The projects a list draws, in the person's order: without the hidden ones, unless a search is on.
 * A search reads every project, the hidden ones last.
 */
export function visibleProjectEntries(input: {
  overview: ArtifactsOverview
  projects: Project[]
  tasks: TaskSummary[]
  looks: ProjectLooks
  project?: string
  query?: string
}): VisibleProjectEntry[] {
  const byId = new Map(input.overview.projects.map((p) => [p.id, p]))
  const ordered = orderProjects(
    knownProjects(input.projects, input.tasks),
    input.tasks,
    input.looks,
  )
  const searching = (input.query ?? "").trim() !== ""
  const entries: VisibleProjectEntry[] = []
  for (const ref of ordered) {
    const hidden = input.looks.projects[ref.id]?.hidden === true
    if (hidden && !searching) continue
    if (input.project && ref.id !== input.project) continue
    const data = byId.get(ref.id)
    if (data === undefined) continue
    entries.push({ ref, data, facts: projectFacts(ref, input.looks), byId, hidden })
  }
  return entries.sort((a, b) => Number(a.hidden) - Number(b.hidden))
}

/** The project's own drafts as a list shows them: a selection frozen for a Plan is not one of them. */
export const listedDrafts = (project: ProjectArtifacts): Artifact[] =>
  project.personal.filter((artifact) => !isFrozenSelection(artifact.file))
