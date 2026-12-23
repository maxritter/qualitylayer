// Parameters ql/standard no longer has. Saved defaults and repository factories made before may
// still name one: they load as if it was never written, and the next save leaves it out.

/** Each retired parameter with the definition it had. */
const RETIRED: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  qltyWhileBuilding: { type: "boolean", default: true, scope: "task" },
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
export function dropRetiredFromOverlay(factory: Tree): void {
  const stages = treeAt(treeAt(factory, "blueprint"), "stages") ?? {}
  for (const id of Object.keys(stages)) dropCondition(treeAt(treeAt(stages, id), EXT))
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
