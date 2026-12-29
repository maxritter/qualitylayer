// The building blocks a stage is made of, group by group, as the panel lists them.
import type { FactorySpec, FactoryStageDef } from "../../../factory-contracts.ts"
import { blockName } from "../factory-words.ts"

type Block = { id: string; ref: string; name: string }
export type BlockGroup = { title: string; blocks: readonly Block[] }

/** A stage's building block; the factory's own label names it where it has one. */
const block = (ref: string, id = ref, label?: string): Block => ({
  id,
  ref,
  name: label ?? blockName(ref),
})

type CheckStep = FactorySpec["suites"][string]["steps"][number]
type PlanEdit = NonNullable<FactoryStageDef["planSections"]>[number]

function checkRef(step: CheckStep): string {
  if (step.kind === "component") return step.component
  return step.kind === "builtin" ? `ql/check/${step.use}` : `local/${step.id}`
}

function planRef(edit: PlanEdit): string {
  if (edit.op === "component") return edit.component
  return edit.op === "add" ? `custom:${edit.id}` : edit.target
}

/** Two reviews can ask the same kind of question; the factory's own label tells them apart. */
function reviewBlock(spec: FactorySpec, id: string): Block {
  const review = spec.reviews[id]
  const ref = review?.component ?? (review ? `ql/review/${review.kind}` : id)
  return block(ref, id, review?.label)
}

/** The groups that hold something. A factory's own page names its sections and blocks itself. */
export function stageBlockGroups(
  spec: FactorySpec,
  stage: FactoryStageDef,
  hasOwnPage: boolean,
): BlockGroup[] {
  const checks = stage.suite ? (spec.suites[stage.suite]?.steps ?? []) : []
  const planSections = hasOwnPage ? [] : (stage.planSections ?? [])
  const groups: BlockGroup[] = [
    { title: "Its page", blocks: stage.component ? [block(stage.component)] : [] },
    { title: "Plan sections", blocks: planSections.map((edit) => block(planRef(edit))) },
    { title: "Build blocks", blocks: (stage.buildBlocks ?? []).map((ref) => block(ref)) },
    {
      title: "Checks",
      blocks: checks.map((step) => block(checkRef(step), step.id, step.label)),
    },
    { title: "Reviews", blocks: (stage.parallel ?? []).map((id) => reviewBlock(spec, id)) },
    { title: "Verify & ship", blocks: (stage.verifyBlocks ?? []).map((ref) => block(ref)) },
  ]
  return groups.filter(({ blocks }) => blocks.length > 0)
}
