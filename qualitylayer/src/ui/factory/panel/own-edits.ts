// What the panel changed in the factory.yaml of a factory of one's own, compared with the saved one,
// and the text a save writes. Every choice and every Reset writes the text again from the file, so a
// value that is the saved one again leaves no trace.
import type { FactorySpec, MemoryStagePolicy } from "../../../factory-contracts.ts"
import { updateParameterDefaultInYaml, updateStageMemoryInYaml } from "../factory-yaml-edit.ts"
import { addStagePageInYaml, dropStageKeyInYaml } from "../stage-page-yaml.ts"
import { paramValues } from "../standard-config.ts"
import type { ParamPatch } from "./panel-values.ts"

export type OwnEdits = {
  params: ParamPatch
  memory: Record<string, MemoryStagePolicy>
  /** The page file a stage names; null where its page is taken out. */
  pages: Record<string, string | null>
}
export const NO_EDITS: OwnEdits = { params: {}, memory: {}, pages: {} }

const kept = <Value>(record: Record<string, Value>, keep: (id: string, value: Value) => boolean) =>
  Object.fromEntries(Object.entries(record).filter(([id, value]) => keep(id, value)))

/** What stands in the file, in the shape of the edits. */
function standing({ blueprint: { stages } }: FactorySpec) {
  return {
    memory: (id: string) => stages[id]?.memory,
    page: (id: string) => stages[id]?.page?.file ?? null,
  }
}

/** The edits that change something in the saved factory. */
export function real(saved: FactorySpec, { params, memory, pages }: OwnEdits): OwnEdits {
  const values = paramValues(saved)
  const stage = standing(saved)
  return {
    params: kept(params, (id, value) => values[id] !== value),
    memory: kept(memory, (id, value) => JSON.stringify(stage.memory(id)) !== JSON.stringify(value)),
    pages: kept(pages, (id, file) => stage.page(id) !== file),
  }
}

/** The edits between the saved factory and the one its unsaved text describes. */
export function editsOf(saved: FactorySpec, edited: FactorySpec): OwnEdits {
  const stages = Object.values(edited.blueprint.stages)
  return real(saved, {
    params: paramValues(edited),
    memory: Object.fromEntries(
      stages.flatMap(({ id, memory }) => (typeof memory === "string" ? [[id, memory]] : [])),
    ),
    pages: Object.fromEntries(stages.map(({ id, page }) => [id, page?.file ?? null])),
  })
}

export const joined = (one: OwnEdits, other: OwnEdits): OwnEdits => ({
  params: { ...one.params, ...other.params },
  memory: { ...one.memory, ...other.memory },
  pages: { ...one.pages, ...other.pages },
})

const COUNTED = ["params", "memory", "pages"] as const
export const countEdits = (edits: OwnEdits): number =>
  COUNTED.reduce((sum, kind) => sum + Object.keys(edits[kind]).length, 0)

/** The text with the edits in it, in the lines its author wrote. */
export function withEdits(yaml: string, { params, memory, pages }: OwnEdits): string {
  let text = yaml
  for (const [id, value] of Object.entries(params))
    text = updateParameterDefaultInYaml(text, id, value)
  for (const [id, policy] of Object.entries(memory))
    text = updateStageMemoryInYaml(text, id, policy)
  for (const [id, file] of Object.entries(pages))
    text = file === null ? dropStageKeyInYaml(text, id, "page") : addStagePageInYaml(text, id, file)
  return text
}

const byCode = (one: string, other: string) => Number(one > other) - Number(one < other)

/** Two texts made of the same lines: the same edits, made in another order. */
export function sameLines(one: string, other: string): boolean {
  const sorted = (text: string) => text.split(/\r?\n/).sort(byCode).join("\n")
  return sorted(one) === sorted(other)
}
