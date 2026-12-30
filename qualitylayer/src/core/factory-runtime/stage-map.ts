// What a stage of a blueprint is, read from the spec alone: the App reads this module too.

import type { FactoryReviewDef, FactorySpec, FactoryStageDef } from "../../factory-contracts.ts"

/** The stage, or one of these reviews it hands out, looks at the running product. */
export const needsEnvironment = (
  stage: Pick<FactoryStageDef, "needs">,
  reviews: readonly (Pick<FactoryReviewDef, "needs"> | undefined)[],
): boolean => [stage, ...reviews].some((each) => each?.needs !== undefined)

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
