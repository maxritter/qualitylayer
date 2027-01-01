// `checks` and `reviewed_by` on a stage are read as stages of their own (stage-shorthand.ts). The page
// draws them where they are written: on the stage itself.
import type { FactoryEdgeDef, FactorySpec, FactoryStageDef } from "../../../factory-contracts.ts"
import { checkWords } from "../panel/panel-rows.ts"

/** The stage an added one is written on; any other stage is its own. */
export const holderOf = ({ blueprint }: FactorySpec, stageId: string): string => {
  const held = blueprint.stages[stageId]?.partOf
  return held !== undefined && Object.hasOwn(blueprint.stages, held) ? held : stageId
}

/** A stage with its checks and review back on it, leading where the last of them leads. */
function holding(spec: FactorySpec, stage: FactoryStageDef): FactoryStageDef {
  const parts = spec.blueprint.stageOrder.flatMap((id) => {
    const part = spec.blueprint.stages[id]
    return part && id !== stage.id && holderOf(spec, id) === stage.id ? [part] : []
  })
  const last = parts.at(-1)
  if (!last) return { ...stage, to: stage.to.map((edge) => heldEdge(spec, edge)) }
  const suite = parts.find((part) => part.suite)?.suite
  const parallel = parts.flatMap((part) => part.parallel ?? [])
  // The ways back to the stage itself are its rounds; only the way on is a line.
  const onward = last.to.filter((edge) => holderOf(spec, edge.stage) !== stage.id)
  return {
    ...stage,
    ...(suite ? { suite } : {}),
    ...(parallel.length > 0 ? { parallel } : {}),
    to: onward.map((edge) => ({ stage: holderOf(spec, edge.stage) })),
  }
}

const heldEdge = (spec: FactorySpec, edge: FactoryEdgeDef): FactoryEdgeDef => ({
  ...edge,
  stage: holderOf(spec, edge.stage),
})

/** The factory with no stage for what stands on another. */
export function foldShortForm(spec: FactorySpec): FactorySpec {
  const { blueprint } = spec
  const own = blueprint.stageOrder.filter((id) => holderOf(spec, id) === id)
  if (own.length === blueprint.stageOrder.length) return spec
  const stages = Object.fromEntries(
    own.flatMap((id) => {
      const stage = blueprint.stages[id]
      return stage ? [[id, holding(spec, stage)]] : []
    }),
  )
  return { ...spec, blueprint: { ...blueprint, stageOrder: own, stages } }
}

/** "2 checks, 1 review" of a stage that holds them itself, as the panel counts them; "" on any other. */
export function heldWords(spec: FactorySpec, folded: FactorySpec, stageId: string): string {
  const stage = folded.blueprint.stages[stageId]
  const holds =
    stage?.surface === "verify" ||
    spec.blueprint.stageOrder.some((id) => id !== stageId && holderOf(spec, id) === stageId)
  return stage && holds ? checkWords(folded, stage).join(", ") : ""
}
