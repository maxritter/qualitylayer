// What Settings › General › New tasks offers as a default factory: only launchable task
// factories (valid, kind task). An automation such as a PR watcher runs on its own and a review
// factory is started from a pull request, so neither is ever a new-task default. The server refuses
// both too; this list never offers them. The computer's list is the built-ins and the person's own;
// a repository's adds its own task factories. Choices compare by id, never by name: a repository factory may share a
// built-in's name.

import { type FactoryDiscoveryEntry, STANDARD_FACTORY_ID } from "../../factory-contracts.ts"

/** A factory a new task can start from. */
export function launchable(
  entry: Pick<FactoryDiscoveryEntry, "background" | "kind" | "valid">,
): boolean {
  return entry.kind === "task" && !entry.background && entry.valid
}

export function factoryName(entry: Pick<FactoryDiscoveryEntry, "id" | "name">): string {
  if (entry.id === STANDARD_FACTORY_ID) return "Standard"
  return entry.name || entry.id
}

/** A built-in's name while its list is unread or could not be read: ql/hotfix reads Hotfix. */
export function nameOfId(id: string): string {
  if (id === STANDARD_FACTORY_ID) return "Standard"
  if (!id.startsWith("ql/")) return id
  const words = id.slice(3).replace(/-/g, " ")
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The task factories no repository holds, from any lists read, Standard first; Standard even when none was read. */
export function builtinTaskFactories(
  lists: readonly (readonly FactoryDiscoveryEntry[])[],
): FactoryDiscoveryEntry[] {
  const found = new Map<string, FactoryDiscoveryEntry>()
  for (const list of lists)
    for (const entry of list)
      if ((entry.builtIn || entry.personal) && launchable(entry) && !found.has(entry.id))
        found.set(entry.id, entry)
  if (!found.has(STANDARD_FACTORY_ID)) found.set(STANDARD_FACTORY_ID, STANDARD_ENTRY)
  return [...found.values()].sort(
    (a, b) => Number(b.id === STANDARD_FACTORY_ID) - Number(a.id === STANDARD_FACTORY_ID),
  )
}

/** A repository's own task factories: its folders under `.qualitylayer/factories/`. */
export function repoTaskFactories(list: readonly FactoryDiscoveryEntry[]): FactoryDiscoveryEntry[] {
  return list.filter((entry) => !entry.builtIn && !entry.personal && launchable(entry))
}

export type DefaultOption = {
  id: string
  name: string
  origin: "builtin" | "personal" | "repo" | "missing"
}

/**
 * One repository's choices: a built-in, one of the person's or one of its own, which stands in place of
 * the person's of that name. `own` is null while its list is unread
 * (or could not be read): a saved choice then stays as it is, never called unavailable on a guess.
 */
export function repoOptions(
  builtins: readonly FactoryDiscoveryEntry[],
  own: readonly FactoryDiscoveryEntry[] | null,
  saved: string | undefined,
): DefaultOption[] {
  const options: DefaultOption[] = [
    ...builtins
      .filter((entry) => !own?.some(({ id }) => id === entry.id))
      .map((entry) => ({
        id: entry.id,
        name: factoryName(entry),
        origin: entry.personal ? ("personal" as const) : ("builtin" as const),
      })),
    ...(own ?? []).map((entry) => ({
      id: entry.id,
      name: factoryName(entry),
      origin: "repo" as const,
    })),
  ]
  // A saved choice this repository no longer offers stays visible, so the person sees what applies.
  if (saved !== undefined && !options.some((option) => option.id === saved))
    options.push(
      own === null
        ? {
            id: saved,
            name: nameOfId(saved),
            origin: saved.startsWith("ql/") ? "builtin" : "repo",
          }
        : { id: saved, name: nameOfId(saved), origin: "missing" },
    )
  return options
}

/** The names two or more options share: those options also say where they come from. */
export function sharedNames(options: readonly DefaultOption[]): Set<string> {
  const seen = new Set<string>()
  const shared = new Set<string>()
  for (const option of options) {
    if (seen.has(option.name)) shared.add(option.name)
    seen.add(option.name)
  }
  return shared
}

export const STANDARD_ENTRY: FactoryDiscoveryEntry = {
  id: STANDARD_FACTORY_ID,
  name: "Standard",
  builtIn: true,
  kind: "task",
  relDir: null,
  valid: true,
  errorCount: 0,
  warningCount: 0,
  stageCount: 3,
  stages: [],
  triggerSummary: "By hand",
  gitShareState: "unknown",
}
