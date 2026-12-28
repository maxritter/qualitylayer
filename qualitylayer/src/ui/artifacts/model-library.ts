// Library groups for the Artifacts Library view.

import type {
  Artifact,
  ArtifactsOverview,
  BrokenArtifact,
  LastingArtifact,
  ProjectArtifacts,
} from "../../core/artifact/format.ts"
import type { ProjectLooks } from "../../core/project-look.ts"
import type { Project, TaskSummary } from "../api.ts"
import { matchesQuery, type ProjectFacts, projectFacts } from "../sidebar/project-model.ts"
import {
  conflictPages,
  lastingTime,
  listedDrafts,
  rowText,
  sortRows,
  visibleProjectEntries,
} from "./model-rows.ts"

/** Library: the active reusable artifacts; Archived: the archived ones, each once under its owner. */
export type LibraryView = "library" | "archived"
export type LibrarySort = "changed" | "name" | "pages" | "busy"
export const LIBRARY_SORTS: readonly [LibrarySort, string][] = [
  ["changed", "Recently changed"],
  ["name", "Name A–Z"],
  ["pages", "Most pages"],
  ["busy", "Being changed first"],
]
/** Rows a project shows before Show more, and how many more each press adds. */
export const LIBRARY_FIRST = 8
export const LIBRARY_MORE = 25

/** One row of the Library: a registered artifact (by owner and folder name) or an artifact only on this computer. */
export type LibraryRow =
  | {
      kind: "lasting"
      key: string
      artifact: LastingArtifact
      owner: string
      /** False when this project only lists another project's artifact. */
      own: boolean
      alsoIn: ProjectFacts[]
    }
  | { kind: "personal"; key: string; artifact: Artifact; owner: string }
  | { kind: "broken"; key: string; artifact: BrokenArtifact; owner: string }

export type LibraryGroup = {
  facts: ProjectFacts
  /** The person hid the project; it is listed only because a search found something in it. */
  hidden: boolean
  rows: LibraryRow[]
  /** Rows shown only because they changed during this search (see `keep`). */
  kept: string[]
  /** Everything the project holds in this view, before the search. */
  total: number
  /** Artifacts an open task is changing, and those two tasks change on the same page. */
  busy: number
  conflicts: number
  /** The newest change of its artifacts, for the folded header. */
  updated: number
}

export type LibraryInput = {
  overview: ArtifactsOverview
  projects: Project[]
  tasks: TaskSummary[]
  looks: ProjectLooks
  view: LibraryView
  query: string
  /** One project's id, or "" for all of them. */
  project: string
  sort: LibrarySort
  /**
   * Rows (by key) changed during this search: a rename can take a row out of what the search
   * matches, and the row stays, with its menu and focus, until the search changes.
   */
  keep?: ReadonlySet<string>
}

const isLiveInView = (artifact: LastingArtifact, view: LibraryView): boolean =>
  artifact.deletedAt === undefined &&
  (view === "archived" ? artifact.archivedAt !== undefined : artifact.archivedAt === undefined)

function collectLibraryRows(
  projectId: string,
  data: ProjectArtifacts,
  view: LibraryView,
  factsOf: (id: string) => ProjectFacts,
): LibraryRow[] {
  const rows: LibraryRow[] = []
  for (const entry of data.lasting) {
    if ("broken" in entry) {
      if (view === "library")
        rows.push({
          kind: "broken",
          key: `${projectId}:${entry.name}`,
          artifact: entry,
          owner: projectId,
        })
    } else if (isLiveInView(entry, view)) {
      rows.push({
        kind: "lasting",
        key: `${projectId}:${entry.name}`,
        artifact: entry,
        owner: projectId,
        own: true,
        alsoIn: entry.alsoIn.map(factsOf),
      })
    }
  }
  if (view !== "library") return rows
  for (const other of data.also) {
    if (isLiveInView(other.artifact, view)) {
      rows.push({
        kind: "lasting",
        key: `${other.project}:${other.artifact.name}@${projectId}`,
        artifact: other.artifact,
        owner: other.project,
        own: false,
        alsoIn: [factsOf(other.project)],
      })
    }
  }
  for (const artifact of listedDrafts(data)) {
    rows.push({
      kind: "personal",
      key: `${projectId}:${artifact.file}`,
      artifact,
      owner: projectId,
    })
  }
  return rows
}

function buildLibraryGroup(
  { facts, hidden }: Pick<LibraryGroup, "facts" | "hidden">,
  all: LibraryRow[],
  input: LibraryInput,
  query: string,
): LibraryGroup | null {
  const matches = (row: LibraryRow) => matchesQuery(rowText(row, facts.label), query)
  const filtered =
    query === "" ? all : all.filter((row) => matches(row) || input.keep?.has(row.key) === true)
  const rows = sortRows(filtered, input.sort)
  if ((query !== "" && rows.length === 0) || (input.view === "archived" && all.length === 0)) {
    return null
  }
  const lasting = all.flatMap((r) => (r.kind === "lasting" ? [r.artifact] : []))
  return {
    facts,
    hidden,
    rows,
    kept: query === "" ? [] : rows.filter((row) => !matches(row)).map((row) => row.key),
    total: all.length,
    busy: lasting.filter((d) => d.changing.length > 0).length,
    conflicts: lasting.filter((d) => conflictPages(d).length > 0).length,
    updated: lasting.reduce((at, d) => Math.max(at, lastingTime(d)), 0),
  }
}

/**
 * The Library by project in the sidebar's order; a search also reads the projects the person hid. A deleted artifact never lists; an archived one lists
 * only in Archived, once, under its owner. An artifact another project lists shows there too, opening its
 * owner's. Artifacts only on this computer stay in the Library with their own guarded management.
 */
export function libraryGroups(input: LibraryInput): LibraryGroup[] {
  const query = input.query.trim()
  const entries = visibleProjectEntries(input)
  const groups: LibraryGroup[] = []
  for (const { ref, data, facts, byId, hidden } of entries) {
    const factsOf = (id: string) =>
      projectFacts({ id, name: byId.get(id)?.name ?? id }, input.looks)
    const all = collectLibraryRows(ref.id, data, input.view, factsOf)
    const group = buildLibraryGroup({ facts, hidden }, all, input, query)
    if (group !== null) groups.push(group)
  }
  return groups
}
