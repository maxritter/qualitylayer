// The blocks of a drawn page as Markdown: headings, paragraphs, lists, tables, quotes and code.

import { DIAGRAM_SOURCE, diagramText, isDiagram } from "../artifact/diagrams.ts"
import { type PageSection, sectionOf } from "./markdown-drawings.ts"
import { lineOf, rawText } from "./markdown-inline.ts"
import { cellText, definitions, list } from "./markdown-lists.ts"
import {
  attrOf,
  type Element,
  isBlock,
  isElement,
  isHeading,
  isRead,
  type Node,
  viewOf,
} from "./markdown-nodes.ts"
import { tableOf } from "./markdown-table.ts"

export type BlockOptions = {
  /** The level of the heading this text goes under; its own headings then start below it. */
  under?: number
  /** The picture that stands for a section's drawing, as an address; null where it has none. */
  picture?: (section: PageSection) => string | null
  /** The elements left out, with all that stands inside them. */
  without: readonly Element[]
}

const paragraph = (nodes: readonly Node[]): string =>
  // A line that starts like a list or a heading is a sentence here.
  lineOf(nodes, "markdown").replace(/^(#{1,6}|[-+>]|\d+[.)])(?=\s)/, (mark) =>
    /^\d/.test(mark) ? `${mark.slice(0, -1)}\\${mark.slice(-1)}` : `\\${mark}`,
  )

function code(element: Element): string {
  return isDiagram(element) ? fenced(diagramText(element), "mermaid") : fenced(rawText(element), "")
}

function fenced(raw: string, language: string): string {
  const text = raw.replace(/^\n/, "").trimEnd()
  if (text.trim() === "") return ""
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = "`".repeat(longest + 1)
  return `${fence}${language}\n${text}\n${fence}`
}

function pictureOf(element: Element, options: BlockOptions): string[] {
  const section = options.picture === undefined ? null : sectionOf(element)
  const source = section === null ? null : options.picture?.(section)
  return section !== null && source
    ? [`![${section.label.replace(/[[\]\\]/g, "")}](${source})`]
    : []
}

function block(element: Element, options: BlockOptions): string[] {
  if (options.without.includes(element)) return []
  const view = viewOf(element)
  const inner = own(element, options)
  if (view === undefined || inner.length === 0) return inner
  return [`**${view}**`, ...inner]
}

function heading(element: Element, { under }: BlockOptions): string[] {
  const own = Number(element.tagName.slice(1))
  const level = under ? Math.min(6, under + Math.max(1, own - 1)) : own
  const text = lineOf(element.childNodes, "markdown").replaceAll("**", "")
  return text === "" ? [] : [`${"#".repeat(level)} ${text}`]
}

const reader =
  (options: BlockOptions) =>
  (element: Element): string[] =>
    block(element, options)

/** The elements with a Markdown form of their own; any other is read for the blocks inside it. */
const FORMS: ReadonlyMap<string, (element: Element, options: BlockOptions) => string[]> = new Map([
  ["ul", (element, options) => [list(element, reader(options))]],
  ["ol", (element, options) => [list(element, reader(options))]],
  ["dl", (element, options) => [definitions(element, reader(options))]],
  ["table", (element, options) => [tableOf(element, (cell) => cellText(cell, reader(options)))]],
  ["pre", (element) => [code(element)]],
  [
    "blockquote",
    (element, options) => [
      `> ${blocks(element.childNodes, options).join("\n\n").replaceAll("\n", "\n> ")}`,
    ],
  ],
  ["summary", (element) => [`**${lineOf(element.childNodes, "plain")}**`]],
])

function own(element: Element, options: BlockOptions): string[] {
  if (isHeading(element)) return heading(element, options)
  // A drawn diagram is its picture where pictures go along, else the text it was made from.
  const diagram = attrOf(element, DIAGRAM_SOURCE)
  if (diagram !== undefined)
    return options.picture === undefined
      ? [fenced(diagram, "mermaid")]
      : pictureOf(element, options)
  const form = FORMS.get(element.tagName)
  if (form !== undefined) return form(element, options)
  return [...blocks(element.childNodes, options), ...pictureOf(element, options)]
}

/** A line that opens a file of the change: some of them below each other are a list. */
const opensCode = (node: Node): boolean =>
  isElement(node) && node.tagName === "p" && attrOf(node, "data-ql-code") !== undefined

/** Blocks one after the other; the words between two of them are a paragraph. */
export function blocks(nodes: readonly Node[], options: BlockOptions): string[] {
  const parts: string[] = []
  let line: Node[] = []
  let rows: string[] = []
  const close = () => {
    const words = paragraph(line)
    line = []
    if (words.trim() === "") return
    closeRows()
    parts.push(words)
  }
  const closeRows = () => {
    parts.push(rows.length > 1 ? rows.map((row) => `- ${row}`).join("\n") : rows.join(""))
    rows = []
  }
  for (const node of nodes) {
    if (!isBlock(node) && !(isElement(node) && viewOf(node) !== undefined)) {
      line.push(node)
      continue
    }
    close()
    if (!isRead(node as Element)) continue
    const own = block(node as Element, options)
    if (opensCode(node)) rows.push(...own)
    else {
      closeRows()
      parts.push(...own)
    }
  }
  close()
  closeRows()
  return parts.filter((part) => part.trim() !== "")
}
