// Browser-safe component data projection & Tier 1 static Markdown fallback renderer.
// Must never import node:*, yaml, or ajv so browser UI, print, export & demo stay lean.
import type {
  ComponentDataSource,
  ComponentRenderSpec,
  FactoryDiagnostic,
  RenderNode,
} from "../../factory-contracts.ts"
import { resolveJsonPointer } from "./json-pointer.ts"
import { errorText, isRecord } from "./plain-record.ts"
import { renderCallout, renderDiagram, renderDiff, renderGallery } from "./render-blocks.ts"
import {
  renderCards,
  renderChecklist,
  renderKeyRows,
  renderList,
  renderMetricsStrip,
  renderTable,
} from "./render-rows.ts"
import { formatRenderValue } from "./render-value.ts"
import { extractQlDataFence, parseMarkdownData } from "./section-markdown.ts"

function isTruthyWhen(data: unknown, when?: string): boolean {
  if (when === undefined) return true
  const resolved = resolveJsonPointer(data, when)
  if (!resolved.found) return false
  const val = resolved.value
  if (Array.isArray(val)) return val.length > 0
  if (isRecord(val)) return Object.keys(val).length > 0
  return Boolean(val)
}

type ContainerNode = Extract<RenderNode, { as: "fold" | "tabs" }>

function renderContainer(node: ContainerNode, data: unknown): string {
  if (node.as === "tabs") {
    return node.tabs
      .map((tab) => {
        const inner = renderFallbackMarkdown(tab.children, data)
        return inner ? `#### ${tab.label}\n\n${inner}` : ""
      })
      .filter(Boolean)
      .join("\n\n")
  }
  const inner = renderFallbackMarkdown(node.children, data)
  if (!inner) return ""
  return `<details${node.open ? " open" : ""}>\n<summary>${node.label}</summary>\n\n${inner}\n\n</details>`
}

type ValueNode = Exclude<RenderNode, ContainerNode>
type NodeOf<As extends ValueNode["as"]> = ValueNode & { as: As }

/** Draws the value each primitive's `from` pointer resolved to. */
const VALUE_RENDERERS: {
  [As in ValueNode["as"]]: (node: NodeOf<As>, value: unknown) => string
} = {
  text: (_node, value) => formatRenderValue(value),
  "key-rows": (node, value) => renderKeyRows(value, node.rows ?? []),
  bullets: (node, value) => renderList(value, false, node.field),
  numbered: (node, value) => renderList(value, true, node.field),
  table: (node, value) => renderTable(value, node.columns),
  cards: (node, value) => renderCards(value, node.card),
  checklist: (node, value) => renderChecklist(value, node.item),
  diff: (_node, value) => renderDiff(value),
  "metrics-strip": (node, value) => renderMetricsStrip(value, node.metrics),
  diagram: (node, value) => renderDiagram(value, node.syntax ?? "mermaid"),
  callout: (node, value) => renderCallout(value, node.tone ?? "neutral"),
  gallery: (node, value) => renderGallery(value, node.item),
}

function renderValueNode<As extends ValueNode["as"]>(node: NodeOf<As>, data: unknown): string {
  // A manifest that failed its schema can still name a primitive that does not exist.
  if (!Object.hasOwn(VALUE_RENDERERS, node.as)) return ""
  const resolved = resolveJsonPointer(data, node.from)
  return resolved.found ? VALUE_RENDERERS[node.as](node, resolved.value) : ""
}

function renderNodeMarkdown(node: RenderNode, data: unknown): string {
  if (!isTruthyWhen(data, node.when)) return ""
  const isContainer = node.as === "fold" || node.as === "tabs"
  const body = isContainer ? renderContainer(node, data) : renderValueNode(node, data)
  if (!body) return ""
  return node.title ? `### ${node.title}\n\n${body}` : body
}

/**
 * Pure static fallback renderer converting a Tier 1 RenderNode tree + data into clean Markdown.
 * Used for print, PDF, CLI summaries, PR bodies, static Share snapshots, and Tier 2 recovery.
 */
export function renderFallbackMarkdown(tree: readonly RenderNode[], data: unknown): string {
  return tree
    .map((node) => renderNodeMarkdown(node, data))
    .filter((block) => block.trim() !== "")
    .join("\n\n")
}

type SectionInput = {
  render: ComponentRenderSpec
  source: ComponentDataSource
  markdown: string
  file: string | null
}

/** The section's structured data, or null with the reason it could not be read. */
type SectionReading = { data: unknown | null; diagnostics: FactoryDiagnostic[] }

const unreadable = (
  problem: Pick<FactoryDiagnostic, "code" | "message" | "file" | "line">,
): SectionReading => ({ data: null, diagnostics: [{ severity: "warning", ...problem }] })

function readFenceData(markdown: string): SectionReading {
  const fenced = extractQlDataFence(markdown)
  if (!fenced.found) {
    return unreadable({
      code: "ql.component.data-missing",
      message: "No ql-data JSON fence found; rendering raw Markdown fallback.",
      file: "section.md",
    })
  }
  try {
    return { data: JSON.parse(fenced.raw) as unknown, diagnostics: [] }
  } catch (cause) {
    return unreadable({
      code: "ql.component.data-invalid",
      message: `Invalid JSON in ql-data fence: ${errorText(cause)}`,
      file: "section.md",
      line: fenced.line,
    })
  }
}

function readFileData(file: string | null): SectionReading {
  if (file === null || file.trim() === "") {
    return unreadable({
      code: "ql.component.data-missing",
      message: "No structured stage data file found; rendering raw Markdown fallback.",
      file: "data.json",
    })
  }
  try {
    return { data: JSON.parse(file) as unknown, diagnostics: [] }
  } catch (cause) {
    return unreadable({
      code: "ql.component.data-invalid",
      message: `Invalid JSON in stage data file: ${errorText(cause)}`,
      file: "data.json",
    })
  }
}

function readSectionData(input: SectionInput): SectionReading {
  switch (input.source) {
    case "markdown":
      return { data: parseMarkdownData(input.markdown), diagnostics: [] }
    case "fence":
      return readFenceData(input.markdown)
    case "file":
      return readFileData(input.file)
    default:
      return { data: null, diagnostics: [] }
  }
}

/**
 * Resolves component section data from `markdown`, `fence` (`ql-data`), or `file`.
 * Document-first invariant: missing or invalid data NEVER blanks the section — it degrades
 * cleanly to the original Markdown with a non-blocking diagnostic.
 */
export function resolveSectionData(input: SectionInput): {
  data: unknown | null
  fallbackMarkdown: string
  diagnostics: FactoryDiagnostic[]
} {
  const { data, diagnostics } = readSectionData(input)
  if (data === null) return { data: null, fallbackMarkdown: input.markdown, diagnostics }

  const tree = input.render.tier === 1 ? input.render.tree : input.render.fallback
  const rendered = renderFallbackMarkdown(tree, data)
  return {
    data,
    fallbackMarkdown: rendered.trim() !== "" ? rendered : input.markdown,
    diagnostics,
  }
}
