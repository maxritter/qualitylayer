// A task's view of the project's Library: the Artifacts overview read for the task's project (its own
// active artifacts and the ones it shows from other projects), and what each draft of the task says about
// its base ("Draft on App Model › Sidebar, Home", or that the base was archived, deleted or is not
// there). The overview reads every project's tasks, so it is fetched on opening and when an artifact
// changes, never on a timer.

import type { AlsoArtifact, Artifact } from "../../core/artifact/format.ts"
import { dashedName } from "../../core/dashed-name.ts"
import type { Api, BrokenArtifact, LastingArtifact, ProjectArtifacts } from "../api.ts"
import { type Query, useEventCount, useQuery } from "../hooks.ts"

export const readable = (artifact: LastingArtifact | BrokenArtifact): artifact is LastingArtifact =>
  !("broken" in artifact)

export type TaskLasting = {
  /** The task's project in the overview; null while it loads, or when the API does not offer it. */
  project: ProjectArtifacts | null
  /** Its lasting artifacts that read. */
  artifacts: LastingArtifact[]
  /** Its lasting artifacts that do not read, each with the reason. */
  broken: BrokenArtifact[]
  /** Other projects' artifacts it lists too, each with its owner project; active ones only. */
  also: AlsoArtifact[]
  query: Query<{ projects: ProjectArtifacts[] } | null>
  reload: () => void
}

export function useTaskLasting(
  api: Pick<Api, "artifactsOverview"> | undefined,
  project: string | undefined,
): TaskLasting {
  const events = useEventCount("artifacts")
  const query = useQuery(
    () =>
      api?.artifactsOverview !== undefined && project !== undefined && project !== ""
        ? api.artifactsOverview(false)
        : Promise.resolve(null),
    [api, project, events],
  )
  const found = query.data?.projects.find((each) => each.id === project) ?? null
  return {
    project: found,
    // The Library's active artifacts: an archived or deleted one is not offered for new work here.
    artifacts: (found?.lasting ?? [])
      .filter(readable)
      .filter((each) => each.archivedAt === undefined && each.deletedAt === undefined),
    broken: (found?.lasting ?? []).filter((each): each is BrokenArtifact => !readable(each)),
    also: (found?.also ?? []).filter(
      (each) => each.artifact.archivedAt === undefined && each.artifact.deletedAt === undefined,
    ),
    query,
    reload: query.reload,
  }
}

/**
 * What a draft says about the Library artifact it drafts on: the artifact's title, the pages it changes,
 * its owner project (an artifact listed from another project keeps its owner) and whether it is still
 * there. `state` is `archived` or `deleted` for a base that left the Library, `missing` for one that
 * is not there at all; a missing base never resolves to another artifact.
 */
export type DraftLine = {
  artifact: string
  title: string
  pages: string[]
  known: boolean
  owner: string | null
  state: "ok" | "archived" | "deleted" | "missing"
  /** The base as the overview has it, for opening it in its owner project. */
  base?: LastingArtifact
}

export function draftLine(
  draft: Artifact,
  lasting: LastingArtifact[],
  taskId: string,
  /** Every project of the overview and the task's own: a base in another project is found by its owner. */
  everywhere?: { projects: ProjectArtifacts[]; project: string },
): DraftLine | null {
  const on = draft.draftOn
  if (on === undefined) return null
  const owner = on.project ?? everywhere?.project ?? null
  const pool =
    everywhere !== undefined
      ? (everywhere.projects.find((p) => p.id === owner)?.lasting ?? []).filter(readable)
      : lasting
  const artifact = pool.find((each) => each.name === on.artifact)
  if (artifact === undefined)
    return {
      artifact: on.artifact,
      title: on.artifact,
      pages: [],
      known: false,
      owner,
      state: "missing",
    }
  const titleOf = (file: string) => artifact.pages.find((p) => p.page === file)?.title ?? file
  const changing = artifact.changing.find(
    (each) => each.task.id === taskId && each.draft === draft.name,
  )
  const files = changing?.pages ?? (on.page !== undefined ? [on.page] : [])
  return {
    artifact: artifact.name,
    title: artifact.title,
    pages: files.map(titleOf),
    known: true,
    owner,
    state:
      artifact.deletedAt !== undefined
        ? "deleted"
        : artifact.archivedAt !== undefined
          ? "archived"
          : "ok",
    base: artifact,
  }
}

/** The lasting artifacts this task's drafts name (the names), for "This task drafts on it". */
export function draftedOn(drafts: Artifact[]): Set<string> {
  return new Set(
    drafts.flatMap((each) => (each.draftOn !== undefined ? [each.draftOn.artifact] : [])),
  )
}

/** An artifact's name from the words the person typed: lower-case letters, digits and dashes, 60 at most. */
export function slugOf(title: string): string {
  return dashedName(title, 60)
}

/** Whether a link is one the Keep dialog accepts: https, no login in it. Null when it is; else the reason. */
export function linkProblem(text: string): string | null {
  const value = text.trim()
  if (value === "") return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return "That is not a web address. Start it with https://"
  }
  if (url.protocol !== "https:") return "The link must start with https://"
  if (url.username !== "" || url.password !== "") return "The link must not carry a login"
  return null
}
