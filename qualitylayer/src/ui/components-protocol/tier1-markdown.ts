// Browser-safe static Tier 1 fallback for the QL Component Protocol v1.0.0 renderer: a render tree as
// plain Markdown.

import { renderFallbackMarkdown } from "../../core/factory/component-render.ts"
import type { RenderColumn, RenderNode } from "../../factory-contracts.ts"
import { keyRowsToMarkdown } from "./key-rows.ts"
import { evaluateWhen, readItemField, resolvePointer } from "./pointer.ts"
import { formatRenderValue } from "./render-value.ts"

function escapeMdCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ")
}

type NodeOf<Kind extends RenderNode["as"]> = Extract<RenderNode, { as: Kind }>

/** A field the node may leave undeclared: blank then, rather than the whole item. */
function optionalField(item: unknown, field: string | undefined): string {
  return field ? formatRenderValue(readItemField(item, field)) : ""
}

function labelledValues(
  item: unknown,
  columns: readonly RenderColumn[],
  write: (label: string, value: string) => string,
): string {
  return columns
    .map((column) => {
      const value = formatRenderValue(readItemField(item, column.field), column.format)
      return value ? write(column.label, value) : ""
    })
    .filter(Boolean)
    .join(" · ")
}

function listToMarkdown(node: NodeOf<"bullets" | "numbered">, items: readonly unknown[]): string {
  return items
    .map((item, idx) => {
      const text = formatRenderValue(readItemField(item, node.field))
      return text ? `${node.as === "numbered" ? `${idx + 1}.` : "-"} ${text}` : ""
    })
    .filter(Boolean)
    .join("\n")
}

function tableToMarkdown({ columns }: NodeOf<"table">, items: readonly unknown[]): string {
  if (columns.length === 0 || items.length === 0) return ""
  const tableRow = (cells: readonly string[]) => `| ${cells.join(" | ")} |`
  return [
    tableRow(columns.map((c) => escapeMdCell(c.label))),
    tableRow(columns.map((c) => (c.align === "end" ? "---:" : "---"))),
    ...items.map((item) =>
      tableRow(
        columns.map((c) => escapeMdCell(formatRenderValue(readItemField(item, c.field), c.format))),
      ),
    ),
  ].join("\n")
}

function cardToMarkdown({ card }: NodeOf<"cards">, item: unknown): string {
  const title = formatRenderValue(readItemField(item, card.title))
  const body = optionalField(item, card.body)
  const meta = labelledValues(item, card.meta ?? [], (label, value) => `${label}: ${value}`)
  return `- **${title}**${body ? ` — ${body}` : ""}${meta ? ` (${meta})` : ""}`
}

function checkToMarkdown({ item: fields }: NodeOf<"checklist">, entry: unknown): string {
  const label = formatRenderValue(readItemField(entry, fields.label))
  const state = formatRenderValue(readItemField(entry, fields.state), "state")
  const note = optionalField(entry, fields.note)
  const checked = /^(pass|passed|done|true|checked|ok)$/i.test(state)
  return `- [${checked ? "x" : " "}] ${label}${state ? ` (${state})` : ""}${note ? ` — ${note}` : ""}`
}

function imageToMarkdown({ item: fields }: NodeOf<"gallery">, item: unknown): string {
  const src = formatRenderValue(readItemField(item, fields.src))
  return `- ${optionalField(item, fields.caption) || src}`
}

function fenced(syntax: string, code: string): string {
  return `\`\`\`${syntax}\n${code}\n\`\`\``
}

function diffToMarkdown(value: unknown): string {
  if (typeof value === "string") return value.trim() === "" ? "" : fenced("diff", value)
  if (!value || typeof value !== "object") return ""
  const record = value as Record<string, unknown>
  const textOf = (key: string) => (typeof record[key] === "string" ? record[key] : "")
  const unified = textOf("unified")
  if (unified) return fenced("diff", unified)
  const before = textOf("before")
  const after = textOf("after")
  return before || after ? `- Before: ${before}\n- After: ${after}` : ""
}

function childrenToMarkdown(children: readonly RenderNode[], data: unknown): string {
  return children
    .map((child) => nodeToMarkdown(child, data))
    .filter(Boolean)
    .join("\n\n")
}

/** `value` is what the node reads from; `data` is the whole section, for the nodes that hold others. */
type BodyWriter<Kind extends RenderNode["as"]> = (
  node: NodeOf<Kind>,
  value: unknown,
  data: unknown,
) => string

const itemsOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

const textOf = (value: unknown): string =>
  typeof value === "string" ? value.trim() : formatRenderValue(value)

const BODY_WRITERS: { [Kind in RenderNode["as"]]: BodyWriter<Kind> } = {
  text: (_node, value) => textOf(value),
  "key-rows": (node, value) => keyRowsToMarkdown(value, node.rows),
  bullets: (node, value) => listToMarkdown(node, itemsOf(value)),
  numbered: (node, value) => listToMarkdown(node, itemsOf(value)),
  table: (node, value) => tableToMarkdown(node, itemsOf(value)),
  cards: (node, value) =>
    itemsOf(value)
      .map((item) => cardToMarkdown(node, item))
      .join("\n"),
  checklist: (node, value) =>
    itemsOf(value)
      .map((item) => checkToMarkdown(node, item))
      .join("\n"),
  gallery: (node, value) =>
    itemsOf(value)
      .map((item) => imageToMarkdown(node, item))
      .join("\n"),
  diff: (_node, value) => diffToMarkdown(value),
  "metrics-strip": (node, value) =>
    labelledValues(value, node.metrics, (label, text) => `**${label}:** ${text}`),
  diagram: (node, value) => {
    const code = typeof value === "string" ? value.trim() : ""
    return code ? fenced(node.syntax ?? "mermaid", code) : ""
  },
  callout: (_node, value) => {
    const text = formatRenderValue(value)
    return text ? `> ${text.replace(/\r?\n/g, "\n> ")}` : ""
  },
  fold: (node, _value, data) => childrenToMarkdown(node.children, data),
  tabs: (node, _value, data) =>
    node.tabs
      .map((tab) => titled("####", tab.label, childrenToMarkdown(tab.children, data)))
      .filter(Boolean)
      .join("\n\n"),
}

function nodeBodyToMarkdown(node: RenderNode, data: unknown): string {
  // A manifest that failed its schema can still name a primitive that does not exist.
  if (!Object.hasOwn(BODY_WRITERS, node.as)) return ""
  const write = BODY_WRITERS[node.as] as BodyWriter<RenderNode["as"]>
  const value = "from" in node ? resolvePointer(data, node.from) : undefined
  return write(node, value, data)
}

function titled(marks: string, title: string, body: string): string {
  return body ? `${marks} ${title}\n\n${body}` : ""
}

function nodeToMarkdown(node: RenderNode, data: unknown): string {
  if (!evaluateWhen(data, node.when)) return ""
  const body = nodeBodyToMarkdown(node, data)
  if (node.as === "fold") return titled("###", node.label, body)
  return node.title ? titled("###", node.title, body) : body
}

/**
 * Render a Tier 1 tree to plain Markdown for print, PDF, static Share, CLI, and fallback views.
 * Delegates to WS1 `core/factory/component-render.ts` when implemented and falls back locally.
 */
export function renderTier1ToMarkdown(
  tree: readonly RenderNode[],
  data: unknown,
  fallbackMarkdown = "",
): string {
  const fromCore = renderFallbackMarkdown(tree, data).trim()
  if (fromCore !== "") return fromCore
  if (data !== null && data !== undefined && tree.length > 0) {
    const built = tree
      .map((node) => nodeToMarkdown(node, data))
      .filter((chunk) => chunk.trim() !== "")
      .join("\n\n")
      .trim()
    if (built !== "") return built
  }
  return fallbackMarkdown.trim()
}
