// Standard's parameters as `factory show` and `factory defaults` print them: grouped by stage, with
// the value in force and where it comes from.
import type { FactoryParameterDef, FactorySpec } from "../../factory-contracts.ts"

type Origin = "project" | "personal" | "factory"
type Row = {
  id: string
  label: string
  type: FactoryParameterDef["type"]
  value: string | boolean | number
  default: string | boolean | number
  origin: Origin
  group?: string
  choices?: string[]
}

type Overrides = Readonly<Record<string, unknown>>

/** The project's own value stands before the person's, and both before the factory's. */
function originOf(id: string, personal: Overrides, project: Overrides): Origin {
  if (Object.hasOwn(project, id)) return "project"
  return Object.hasOwn(personal, id) ? "personal" : "factory"
}

/** Parameters grouped by the stage panel they belong to, with their effective value and origin. */
export function stageGroups(
  builtin: Readonly<Record<string, string | boolean | number>>,
  effective: FactorySpec,
  personal: Overrides,
  project: Overrides,
) {
  const groups = new Map<string, Row[]>()
  for (const [id, def] of Object.entries(effective.parameters)) {
    if (def.supersededBy) continue
    const stage = def.stage ?? "general"
    const row: Row = {
      id,
      label: def.label ?? id,
      type: def.type,
      value: def.default,
      default: builtin[id] ?? def.default,
      origin: originOf(id, personal, project),
      ...(def.group ? { group: def.group } : {}),
      ...(def.type === "enum" ? { choices: def.choices.map((c) => c.value) } : {}),
    }
    groups.set(stage, [...(groups.get(stage) ?? []), row])
  }
  const order = effective.blueprint.stageOrder
  return [...groups.entries()]
    .sort(([a], [b]) => rank(order, a) - rank(order, b))
    .map(([stage, parameters]) => ({ stage, parameters }))
}

const rank = (order: readonly string[], stage: string) =>
  order.includes(stage) ? order.indexOf(stage) : order.length

export function groupsText(groups: ReturnType<typeof stageGroups>): string[] {
  return groups.flatMap(({ stage, parameters }) => [
    `${stage}:`,
    ...parameters.map(
      (p) =>
        `  ${p.id} = ${String(p.value)}${p.origin === "factory" ? "" : `  (${p.origin} default; built-in ${String(p.default)})`}`,
    ),
  ])
}
