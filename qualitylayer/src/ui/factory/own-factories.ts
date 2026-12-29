// The person's and the repositories' own factories as the Factories page shows them: each once, with
// every place that holds the same one.

import type { FactoryDiscoveryEntry } from "../../factory-contracts.ts"
import { plural } from "./factory-format.ts"

export type DirectoryProject = { id: string; name: string }

/** Tasks first, then what a review or a schedule starts. */
const KIND_ORDER = ["task", "review", "automation"]
export const byKind = (a: FactoryDiscoveryEntry, b: FactoryDiscoveryEntry) =>
  KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)

/** A factory with every place that holds the same one. */
export type OwnFactory = { entry: FactoryDiscoveryEntry; places: PlacedFactory[] }
type PlacedFactory = { entry: FactoryDiscoveryEntry; project?: DirectoryProject }

/** The first of a repository's checkouts counts: a worktree of it adds nothing. */
const inRepository = (
  project: DirectoryProject,
  factories: readonly FactoryDiscoveryEntry[],
): PlacedFactory[] =>
  factories
    .filter(
      (entry, at) =>
        entry.projectId === project.id &&
        factories.findIndex((f) => f.projectId === project.id && f.id === entry.id) === at,
    )
    .sort((a, b) => byKind(a, b) || a.name.localeCompare(b.name))
    .map((entry) => ({ entry, project }))

/**
 * The person's own factories, then what the given repositories hold, repository by repository. Copies
 * with the same content are one factory with several places. For a single repository, a factory of its
 * own stands in place of the person's of that name, as it does for a task there.
 */
export function ownFactories(
  projects: readonly DirectoryProject[],
  factories: readonly FactoryDiscoveryEntry[],
  single: boolean,
): OwnFactory[] {
  const held = [...projects]
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((project) => inRepository(project, factories))
  const personal = factories
    .filter(
      ({ personal: own, id }) => own && !(single && held.some(({ entry }) => entry.id === id)),
    )
    .map((entry): PlacedFactory => ({ entry }))
  const found = new Map<string, OwnFactory>()
  for (const placed of [...personal, ...held]) {
    const { id, contentDigest } = placed.entry
    const key = `${id} ${contentDigest ?? placed.project?.id}`
    const same = found.get(key)
    if (same) same.places.push(placed)
    else found.set(key, { entry: placed.entry, places: [placed] })
  }
  return [...found.values()]
}

export type WhereUsed = {
  /** The repositories that start new tasks with this copy. */
  startedBy: (placed: PlacedFactory) => readonly DirectoryProject[]
  /** The repository in which a factory opens; empty where each has another one of that name. */
  opensIn: (placed: PlacedFactory) => string
}

/** Where each copy counts: a repository's in that repository, the person's wherever none has its name. */
export function whereUsed(
  projects: readonly DirectoryProject[],
  factories: readonly FactoryDiscoveryEntry[],
  defaultFor: (projectId: string) => string,
): WhereUsed {
  const holds = (projectId: string, id: string) =>
    factories.some((entry) => entry.projectId === projectId && entry.id === id)
  const seenBy = ({ entry, project }: PlacedFactory) =>
    project ? [project] : projects.filter(({ id }) => !holds(id, entry.id))
  return {
    startedBy: (placed) => seenBy(placed).filter(({ id }) => defaultFor(id) === placed.entry.id),
    opensIn: (placed) => seenBy(placed)[0]?.id ?? "",
  }
}

/** "Default in acme/web", or in how many; empty where nothing uses it. */
export function defaultWords(used: readonly DirectoryProject[]): string {
  const [first] = used
  if (!first) return ""
  return `Default in ${used.length === 1 ? first.name : plural(used.length, "repository", "repositories")}`
}

/** The same after "This computer", where a card has less room. */
export const inShort = ([first, ...more]: readonly DirectoryProject[]): string =>
  first ? `default in ${more.length === 0 ? first.name : more.length + 1}` : ""
