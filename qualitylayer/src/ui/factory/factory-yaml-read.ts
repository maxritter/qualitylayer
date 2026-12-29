// The values the panel can change, read back from the person's unsaved factory.yaml: what stands there
// is what a save writes, so the panel and the drawing show it.
import type { FactoryParameterDef, FactorySpec, FactoryStageDef } from "../../factory-contracts.ts"
import { runsInYaml, valueInYaml } from "./factory-yaml-edit.ts"
import { stageKeyInYaml } from "./stage-page-yaml.ts"
import type { ParamValue } from "./standard-config.ts"

const MEMORY = new Set(["auto", "read-only", "off"])

function asValue({ type }: FactoryParameterDef, text: string): ParamValue | undefined {
  if (type === "boolean") return text === "true" ? true : text === "false" ? false : undefined
  if (type === "number")
    return text !== "" && Number.isFinite(Number(text)) ? Number(text) : undefined
  return text
}

function withDefault(def: FactoryParameterDef, yaml: string): FactoryParameterDef {
  const text = valueInYaml(yaml, { section: "parameters", entry: def.id, key: "default" })
  const value = text === undefined ? undefined : asValue(def, text)
  return value === undefined ? def : ({ ...def, default: value } as FactoryParameterDef)
}

function withStageKeys(stage: FactoryStageDef, yaml: string): FactoryStageDef {
  const memory = stageKeyInYaml(yaml, stage.id, "memory")
  const next =
    memory !== undefined && MEMORY.has(memory)
      ? { ...stage, memory: memory as FactoryStageDef["memory"] }
      : stage
  if (!next.page || stageKeyInYaml(yaml, stage.id, "page") !== undefined) return next
  const { page: _removed, ...rest } = next
  return rest
}

const mapped = <Value>(record: Readonly<Record<string, Value>>, change: (value: Value) => Value) =>
  Object.fromEntries(Object.entries(record).map(([id, value]) => [id, change(value)]))

/** The factory as a save of this text leaves it, as far as the panel changes it. */
export function editedSpec(spec: FactorySpec, yaml: string): FactorySpec {
  const { blueprint, background, ...rest } = spec
  const alone = (runsInYaml(yaml) ?? (background && "background")) === "background"
  return {
    ...rest,
    ...(alone ? { background: true as const } : {}),
    parameters: mapped(spec.parameters, (def) => withDefault(def, yaml)),
    blueprint: {
      ...blueprint,
      stages: mapped(blueprint.stages, (each) => withStageKeys(each, yaml)),
    },
  }
}
