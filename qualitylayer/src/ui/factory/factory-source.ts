// Where a stage stands in a factory's files, and what an edit changes in one of them.

import { escapeRegExp } from "../../core/text-boundaries.ts"
import type { FactorySpec, FactoryStageDef } from "../../factory-contracts.ts"

type LineRange = { startLine: number; endLine: number }

export function findStageLineRange(
  yamlContent: string,
  stageId: string,
  spec?: FactorySpec,
): LineRange | null {
  const span = spec?.blueprint.stages[stageId]?.span
  if (span) return { startLine: span.startLine, endLine: span.endLine }
  const lines = yamlContent.split(/\r?\n/)
  const pattern = new RegExp(`^\\s{2,8}${escapeRegExp(stageId)}:\\s*$`)
  const start = lines.findIndex((line) => pattern.test(line))
  if (start === -1) return null
  const indent = (lines[start] ?? "").search(/\S/)
  const length = lines
    .slice(start + 1)
    .findIndex((next) => next.trim() !== "" && next.search(/\S/) <= indent)
  return { startLine: start + 1, endLine: length === -1 ? lines.length : start + 1 + length }
}

const holds = (range: LineRange | null | undefined, line: number): boolean =>
  range ? line >= range.startLine && line <= range.endLine : false

export function findStageAtLine(
  yamlContent: string,
  lineNumber: number,
  spec: FactorySpec,
): string | null {
  const { stageOrder, stages } = spec.blueprint
  return (
    stageOrder.find((id) => holds(stages[id]?.span, lineNumber)) ??
    stageOrder.find((id) => holds(findStageLineRange(yamlContent, id, spec), lineNumber)) ??
    null
  )
}

const slashed = (path: string): string => path.replace(/\\/g, "/")

/** The stage reads this prompt file itself, or one of the stages inside it does. */
function readsPrompt(stage: FactoryStageDef, path: string): boolean {
  return [stage, ...Object.values(stage.scope?.stages ?? {})].some(
    ({ promptFile }) => promptFile && slashed(promptFile) === path,
  )
}

export function stageIdForFile(spec: FactorySpec, relPath: string): string | null {
  const path = slashed(relPath)
  const reader = Object.values(spec.blueprint.stages).find((stage) => readsPrompt(stage, path))
  if (reader) return reader.id
  for (const { automationFile, target } of Object.values(spec.automations)) {
    if (target.kind === "stage" && slashed(automationFile) === path) return target.stage
  }
  return null
}

export type DiffLine = { kind: "same" | "add" | "del"; line: string }

export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = before.split(/\r?\n/)
  const b = after.split(/\r?\n/)
  const out: DiffLine[] = []
  const max = Math.max(a.length, b.length)
  for (let i = 0; i < max; i++) {
    const la = a[i]
    const lb = b[i]
    if (la === lb && la !== undefined) {
      out.push({ kind: "same", line: la })
    } else {
      if (la !== undefined) out.push({ kind: "del", line: la })
      if (lb !== undefined) out.push({ kind: "add", line: lb })
    }
  }
  return out
}
