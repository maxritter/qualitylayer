// What the Config panel changes on a factory of one's own: a parameter's default, a stage's memory.
// Both go into the unsaved factory.yaml.
import type { MemoryStagePolicy } from "../../../factory-contracts.ts"
import { updateParameterDefaultInYaml, updateStageMemoryInYaml } from "../factory-helpers.ts"
import type { ParamValue } from "../standard-config.ts"
import type { FactoryDetail } from "./use-factory-detail.ts"
import type { YamlEdits } from "./use-factory-yaml.ts"

export function useConfigEdits(
  { spec, setSpec, setParamValues }: FactoryDetail,
  yaml: YamlEdits,
  setError: (message: string) => void,
) {
  async function changeParam(id: string, value: ParamValue) {
    if (!spec || spec.builtIn) return
    setParamValues((prev) => ({ ...prev, [id]: value }))
    await yaml.stage(
      (content) => updateParameterDefaultInYaml(content, id, value),
      "Could not stage parameter edit.",
    )
  }

  async function changeMemory(stageId: string, policy: MemoryStagePolicy) {
    const existing = spec?.blueprint.stages[stageId]
    if (!spec || spec.builtIn || !existing) return
    const stages = { ...spec.blueprint.stages, [stageId]: { ...existing, memory: policy } }
    setSpec({ ...spec, blueprint: { ...spec.blueprint, stages } })
    if (typeof policy !== "string") return
    await yaml.stage(
      (content) => updateStageMemoryInYaml(content, stageId, policy),
      "Could not stage memory policy edit.",
    )
  }

  async function saveDraft() {
    const res = await yaml.commit()
    if ("conflict" in res) setError("factory.yaml changed on disk. Open Split or YAML to compare.")
  }

  return { changeParam, changeMemory, saveDraft }
}
