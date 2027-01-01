// Parameters ql/standard no longer has. Saved defaults and repository factories made before may
// still name one: they load as if it was never written, and the next save leaves it out.

/** Each retired parameter with the definition it had. */
const RETIRED: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  qltyWhileBuilding: { type: "boolean", default: true, scope: "task" },
  // Until version 17: the design review of a Plan's page, which 16.2 offered.
  designReview: {
    type: "enum",
    choices: ["off", "auto", "always"].map((value) => ({ value, label: value })),
    default: "off",
    scope: "preset",
  },
}
const EXT = "x-qualitylayer"

type Tree = Record<string, unknown>

const treeAt = (tree: Tree | undefined, key: string): Tree | undefined => {
  const value = tree?.[key]
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Tree)
    : undefined
}

export function withoutRetired<T>(values: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(values).filter(([key]) => !Object.hasOwn(RETIRED, key)))
}

/**
 * Drops them (in place) from a factory that extends a built-in one. One that a condition of the
 * factory's own still reads keeps its definition, so that condition goes on working.
 */
export function dropRetiredFromOverlay(factory: Tree, files: Tree): void {
  const stages = treeAt(treeAt(factory, "blueprint"), "stages") ?? {}
  const changed = Object.keys(stages).map((id) => treeAt(treeAt(stages, id), EXT))
  for (const stage of changed) dropCondition(stage)
  if (!ownDesignReview(factory, files)) dropDesignReview(factory, changed)
  for (const [key, was] of Object.entries(RETIRED)) {
    const ext = treeAt(factory, EXT)
    const parameters = treeAt(ext, "parameters")
    if (JSON.stringify(factory).includes(`"param":${JSON.stringify(key)}`))
      factory[EXT] = {
        ...ext,
        parameters: { ...parameters, [key]: { ...was, ...treeAt(parameters, key) } },
      }
    else if (parameters) delete parameters[key]
  }
}

function dropCondition(stage: Tree | undefined): void {
  const checks = treeAt(stage, "whileBuilding")
  const param = treeAt(checks, "when")?.param
  if (!stage || !checks || typeof param !== "string" || !Object.hasOwn(RETIRED, param)) return
  delete checks.when
  if (Object.keys(checks).length === 0) delete stage.whileBuilding
}

/** Whether the factory defines this review itself, with a worker that is still there to do it. */
function ownDesignReview(factory: Tree, files: Tree): boolean {
  const { kind, worker } = treeAt(treeAt(treeAt(factory, EXT), "reviews"), "design") ?? {}
  if (kind === undefined || worker === undefined) return false
  return worker !== "design-reviewer" || "workers/design-reviewer/worker.md" in files
}

// Until version 17: a repository's changes to the design review Standard had in 16.2.
function dropDesignReview(factory: Tree, stages: (Tree | undefined)[]): void {
  const reviews = treeAt(treeAt(factory, EXT), "reviews")
  if (reviews) delete reviews.design
  for (const stage of stages)
    if (Array.isArray(stage?.parallel))
      stage.parallel = stage.parallel.filter((id) => id !== "design")
}
