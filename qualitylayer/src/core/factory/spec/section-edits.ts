// The Plan section edits a stage or its prompt file asks for, as typed edits.
import type {
  ComponentRef,
  PlanCustomSectionFormat,
  PlanSectionEdit,
} from "../../../factory-contracts.ts"
import { type Fields, textOf } from "../document-values.ts"
import { isRecord } from "../plain-record.ts"

type SectionAnchor = { side: "after" | "before"; target: string }

function anchorOf(item: Fields): SectionAnchor {
  const side = typeof item.before === "string" ? "before" : "after"
  return { side, target: String(item[side] ?? "") }
}

const hasAnchor = (item: Fields) =>
  typeof item.before === "string" || typeof item.after === "string"

function sectionEditOf(item: Fields, originFile: string | undefined): PlanSectionEdit | null {
  if (typeof item.add === "string") {
    return {
      op: "add",
      id: item.add,
      title: String(item.title ?? item.add),
      as: (item.as as PlanCustomSectionFormat) ?? "text",
      anchor: anchorOf(item),
      ...(typeof item.hint === "string" ? { hint: item.hint } : {}),
      ...(originFile ? { originFile } : {}),
    }
  }
  if (typeof item.component === "string") {
    return {
      op: "component",
      component: item.component as ComponentRef,
      ...(typeof item.title === "string" ? { title: item.title } : {}),
      ...(hasAnchor(item) ? { anchor: anchorOf(item) } : {}),
    }
  }
  if (typeof item.move === "string") {
    return { op: "move", target: item.move, anchor: anchorOf(item) }
  }
  const omitted = textOf(item.omit)
  return omitted === undefined ? null : { op: "omit", target: omitted }
}

export function parseSectionEdits(
  rawEdits: unknown,
  originFile?: string,
): PlanSectionEdit[] | undefined {
  if (!Array.isArray(rawEdits)) return undefined
  return rawEdits.filter(isRecord).flatMap((item) => sectionEditOf(item, originFile) ?? [])
}
