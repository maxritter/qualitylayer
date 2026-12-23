// The Plan's skeleton with a factory's own sections in it: each one it adds, under the heading that
// comes before it in the factory's order, and without the ones it leaves out.

import type { FactoryStageDef, ResolvedFactoryRun } from "../../factory-contracts.ts"
import { GUIDANCE_PREFIX } from "../docs/schema-template.ts"
import { resolvePlanLayout } from "./plan-sections.ts"

/** The factory's Plan stage; undefined when it plans in none. */
export const planStageOf = (run: ResolvedFactoryRun): FactoryStageDef | undefined =>
  Object.values(run.pinnedSpec.blueprint.stages).find((stage) => stage.surface === "plan")

type TemplatePart = { title: string | null; text: string }

/** The text before the first heading, then each `## ` section with its heading. */
function partsOf(template: string): TemplatePart[] {
  return template.split(/^(?=## )/m).map((text) => ({
    title: /^## (.+)$/m.exec(text.startsWith("## ") ? text : "")?.[1]?.trim() ?? null,
    text,
  }))
}

/** A comment cannot hold its own end mark. */
const hintText = (hint: string) => hint.replaceAll("-->", "→").trim()

export function withFactorySections(
  template: string,
  run: ResolvedFactoryRun,
  taskType: "feature" | "bugfix",
): string {
  const stage = planStageOf(run)
  const edits = stage?.planSections ?? []
  // A page already names them in its own order.
  if (edits.length === 0 || stage?.page !== undefined) return template
  const { orderedSlots } = resolvePlanLayout({ taskType, edits, verifyProvesAcceptance: true })
  const hints = new Map(
    edits.flatMap((edit) =>
      edit.op === "add" && edit.hint ? [[edit.id, edit.hint] as const] : [],
    ),
  )
  const omitted = new Set(orderedSlots.filter((s) => s.omittedFromPrompt).map((s) => s.title))
  const parts = partsOf(template).filter((part) => part.title === null || !omitted.has(part.title))
  for (const [index, slot] of orderedSlots.entries()) {
    if (slot.builtIn) continue
    const before = new Set(orderedSlots.slice(0, index).map((s) => s.title))
    const at = parts.findLastIndex((part) => part.title === null || before.has(part.title))
    const hint = slot.component
      ? `what the brief asks for under ${slot.title}`
      : (hints.get(slot.id) ?? slot.title)
    const text = `## ${slot.title}\n\n${GUIDANCE_PREFIX} ${hintText(hint)} -->\n\n`
    parts.splice(at + 1, 0, { title: slot.title, text })
  }
  return parts.map((part) => (part.text.endsWith("\n\n") ? part.text : `${part.text}\n`)).join("")
}
