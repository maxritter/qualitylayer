// The Tier 1 primitives that show rows: key rows, lists, tables, cards, checklists and metrics.
// Browser-safe.
import type { RenderColumn, RenderValueFormat } from "../../factory-contracts.ts"
import { isRecord } from "./plain-record.ts"
import { escapeCell, fieldOf, formatRenderValue } from "./render-value.ts"

function keyRowLine(entry: unknown): string {
  if (!isRecord(entry)) return `- ${formatRenderValue(entry)}`
  const label = formatRenderValue(entry.label ?? entry.key ?? entry.name)
  const value = formatRenderValue(entry.value)
  return label ? `- **${label}**: ${value}` : `- ${value}`
}

function recordRowLines(value: Record<string, unknown>, rows: readonly RenderColumn[]): string[] {
  if (rows.length === 0) {
    return Object.entries(value).map(([key, v]) => `- **${key}**: ${formatRenderValue(v)}`)
  }
  return rows.map(
    (col) => `- **${col.label}**: ${formatRenderValue(fieldOf(value, col.field), col.format)}`,
  )
}

export function renderKeyRows(value: unknown, rows: readonly RenderColumn[]): string {
  if (Array.isArray(value)) {
    return value
      .map(keyRowLine)
      .filter((line) => line !== "- ")
      .join("\n")
  }
  return isRecord(value) ? recordRowLines(value, rows).join("\n") : formatRenderValue(value)
}

export function renderList(value: unknown, ordered: boolean, field?: string): string {
  if (!Array.isArray(value) || value.length === 0) return ""
  return value
    .map((item, idx) => {
      const val = field ? fieldOf(item, field) : item
      const prefix = ordered ? `${idx + 1}. ` : "- "
      return `${prefix}${formatRenderValue(val)}`
    })
    .join("\n")
}

export function renderTable(value: unknown, columns: readonly RenderColumn[]): string {
  if (!Array.isArray(value) || value.length === 0 || columns.length === 0) return ""
  const header = `| ${columns.map((c) => escapeCell(c.label)).join(" | ")} |`
  const sep = `| ${columns.map((c) => (c.align === "end" ? "---:" : "---")).join(" | ")} |`
  const body = value.map(
    (row) =>
      `| ${columns
        .map((c) => escapeCell(formatRenderValue(fieldOf(row, c.field), c.format)))
        .join(" | ")} |`,
  )
  return [header, sep, ...body].join("\n")
}

export function renderCards(
  value: unknown,
  card: {
    title: string
    body?: string
    icon?: string
    tone?: string
    meta?: readonly RenderColumn[]
  },
): string {
  if (!Array.isArray(value) || value.length === 0) return ""
  return value
    .map((item) => {
      const title = formatRenderValue(fieldOf(item, card.title))
      const tone = card.tone ? formatRenderValue(fieldOf(item, card.tone)) : ""
      const body = card.body ? formatRenderValue(fieldOf(item, card.body)) : ""
      const heading = tone ? `**${title}** (${tone})` : `**${title}**`
      const parts = [heading]
      if (body) parts.push(body)
      if (card.meta && card.meta.length > 0) {
        const metaStr = card.meta
          .map((m) => `${m.label}: ${formatRenderValue(fieldOf(item, m.field), m.format)}`)
          .join(" · ")
        parts.push(metaStr)
      }
      return `- ${parts.join("\n  ")}`
    })
    .join("\n")
}

export function renderChecklist(
  value: unknown,
  itemSpec: { label: string; state: string; note?: string },
): string {
  if (!Array.isArray(value) || value.length === 0) return ""
  return value
    .map((entry) => {
      const label = formatRenderValue(fieldOf(entry, itemSpec.label))
      const stateRaw = fieldOf(entry, itemSpec.state)
      const state = String(stateRaw ?? "").toLowerCase()
      const checked =
        stateRaw === true || ["done", "passed", "pass", "yes", "true", "ready"].includes(state)
      const mark = checked ? "x" : " "
      const suffix =
        !checked && state && state !== "false" && state !== "pending" ? ` _(${state})_` : ""
      const note = itemSpec.note ? formatRenderValue(fieldOf(entry, itemSpec.note)) : ""
      return `- [${mark}] ${label}${suffix}${note ? ` — ${note}` : ""}`
    })
    .join("\n")
}

export function renderMetricsStrip(
  value: unknown,
  metrics: readonly {
    label: string
    field: string
    format?: RenderValueFormat
  }[],
): string {
  if (!isRecord(value) || metrics.length === 0) return ""
  const header = `| ${metrics.map((m) => escapeCell(m.label)).join(" | ")} |`
  const sep = `| ${metrics.map(() => "---").join(" | ")} |`
  const row = `| ${metrics
    .map((m) => escapeCell(formatRenderValue(fieldOf(value, m.field), m.format)))
    .join(" | ")} |`
  return [header, sep, row].join("\n")
}
