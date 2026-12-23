import type { FactorySpec, FactoryStageDef } from "../../factory-contracts.ts"

export type FlatStageMap = Map<string, { stage: FactoryStageDef; parentScopeId: string | null }>

export function collectStages(spec: FactorySpec): FlatStageMap {
  const map: FlatStageMap = new Map()
  const visit = (
    stages: Readonly<Record<string, FactoryStageDef>>,
    parentScopeId: string | null,
  ) => {
    for (const [id, stage] of Object.entries(stages)) {
      map.set(id, { stage, parentScopeId })
      if (stage.scope) visit(stage.scope.stages, id)
    }
  }
  visit(spec.blueprint.stages, null)
  return map
}
