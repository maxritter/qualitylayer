// Plan section edits, applied in order as the Plan page applies them.
import type { PlanSectionEdit } from "../../../factory-contracts.ts"
import { extensionOf } from "../document-values.ts"
import { planEditProblems } from "../plan-sections.ts"
import { parseSectionEdits } from "../spec/section-edits.ts"
import type { RuleContext } from "./context.ts"
import { addDiag } from "./diagnostics.ts"
import { type FlatStage, stagePromptOf } from "./tree.ts"

const PROVING_SURFACES: readonly unknown[] = ["checks", "reviews", "verify"]

/** The typed edits, each with its place in the list the author wrote. */
const numberedEdits = (edits: readonly unknown[]): { edit: PlanSectionEdit; number: number }[] =>
  edits.flatMap((raw, at) => {
    const edit = parseSectionEdits([raw])?.[0]
    return edit ? [{ edit, number: at + 1 }] : []
  })

function checkStageSections(
  { model, componentSites, out }: RuleContext,
  { stage, path }: FlatStage,
  isProvenLater: boolean,
): void {
  const ext = extensionOf(stage)
  const prompt = stagePromptOf(model, stage)
  const rawEdits = prompt.ext?.sections ?? ext.sections
  if (!Array.isArray(rawEdits) || ext.page !== undefined) return
  const where = prompt.ext?.sections && prompt.file ? prompt.file : `factory.yaml#${path}`
  const numbered = numberedEdits(rawEdits)
  for (const { edit, number } of numbered) {
    if (edit.op !== "component") continue
    componentSites.push({
      ref: edit.component,
      expectedKinds: ["plan-block"],
      where: `${where} edit ${number}`,
    })
  }
  // The resolver the Plan page uses judges every edit, so validation refuses what it would drop.
  const edits = numbered.map(({ edit }) => edit)
  for (const { index, message } of planEditProblems(edits, isProvenLater)) {
    const number = numbered[index]?.number ?? index + 1
    addDiag(out, "ql.sections", `${where} edit ${number}`, message)
  }
}

export function checkPlanSections(context: RuleContext): void {
  const isProvenLater = context.stages.some(({ stage }) =>
    PROVING_SURFACES.includes(extensionOf(stage).surface),
  )
  for (const stage of context.stages) checkStageSections(context, stage, isProvenLater)
}
