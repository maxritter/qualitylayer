// The factories the demo knows: the built-in blueprints and the repositories' own (factory-api.ts says
// where both files come from).

import {
  type ComponentDescriptor,
  type ComponentSectionView,
  type FactoryDiscoveryEntry,
  type FactorySpec,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import { ApiError } from "../http.ts"
import builtinCatalog from "./factory-builtins.json" with { type: "json" }
import repoCatalog from "./factory-repos.json" with { type: "json" }
import { PROJECTS } from "./fixtures.ts"
import { ROUNDS_ENTRY, ROUNDS_FACTORY, ROUNDS_PROJECT } from "./pr-rounds.ts"

/** Factories as the App's server lists and loads them. */
export type DemoFactoryCatalog = {
  entries: FactoryDiscoveryEntry[]
  factories: Record<
    string,
    {
      spec: FactorySpec
      treeDigest: string
      files: Record<string, { content: string; sha256: string }>
    }
  >
}

export const BUILTINS = builtinCatalog as unknown as DemoFactoryCatalog
export const DEMO_TREE_DIGEST =
  "sha256:demo000000000000000000000000000000000000000000000000000000000001"

/** The folders in `factories/` each demo repository holds; the other repositories have none. */
export const DEMO_REPO_FACTORIES: Readonly<Record<string, readonly string[]>> = {
  platform: ["payments", "acme-delivery", "acme-bugfix", "api-review"],
  pay: ["pr-watcher"],
}

/** The repository factories, with the building blocks their pages name and each one's example. */
export type DemoRepoCatalog = DemoFactoryCatalog & {
  components: Record<
    string,
    {
      descriptor: ComponentDescriptor
      files: readonly string[]
      example: unknown
      view: ComponentSectionView
    }
  >
}

export const REPOS = repoCatalog as unknown as DemoRepoCatalog

export const checkoutOf = (projectId: string) =>
  PROJECTS.find((p) => p.id === projectId)?.paths[0] ?? ""

/** Every repository factory with the repository it is in; the rounds are kept in pr-rounds.ts. */
const ownEntries = (project: string, ids: readonly string[]): FactoryDiscoveryEntry[] => [
  ...REPOS.entries.filter((entry) => ids.includes(entry.id)),
  ...(project === ROUNDS_PROJECT ? [ROUNDS_ENTRY] : []),
]

export function repoEntries(projectId?: string): FactoryDiscoveryEntry[] {
  return Object.entries(DEMO_REPO_FACTORIES).flatMap(([project, ids]) =>
    projectId && project !== projectId
      ? []
      : ownEntries(project, ids).map((entry) => ({
          ...entry,
          projectId: project,
          projectName: PROJECTS.find((p) => p.id === project)?.name ?? project,
          checkoutId: checkoutOf(project),
        })),
  )
}

export const repoFactory = (projectId: string, factoryId: string) =>
  repoEntries(projectId).some((entry) => entry.id === factoryId)
    ? { ...REPOS.factories, [ROUNDS_ENTRY.id]: ROUNDS_FACTORY }[factoryId]
    : undefined

export function notFound(what: string): never {
  throw new ApiError(`${what} not found.`, 404, "not_found")
}

export function builtinSpec(factoryId: string): FactorySpec | null {
  return BUILTINS.factories[factoryId]?.spec ?? null
}

export function standardSpec(): FactorySpec {
  return builtinSpec(STANDARD_FACTORY_ID) ?? notFound("Standard")
}
