// The blocks of a drawn page as Markdown: headings, paragraphs, lists, tables, quotes and code.

import { DIAGRAM_SOURCE, diagramText, isDiagram } from "../artifact/diagrams.ts"
import { codeOf, looksLikeCode, rawText } from "./markdown-code.ts"
import { type PageSection, sectionOf } from "./markdown-drawings.ts"
import { lineOf } from "./markdown-inline.ts"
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
import { hasDrawnColumn, tableOf } from "./markdown-table.ts"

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

const bare = (text: string): string => ` ${text.match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? ""} `

/** Whether a view opens with a heading that says its caption already. */
const headedBy = (first = "", caption = ""): boolean =>
  first.startsWith("#") && bare(first).toLowerCase().includes(bare(caption).toLowerCase())

function block(element: Element, options: BlockOptions): string[] {
  if (options.without.includes(element)) return []
  const view = viewOf(element)
  const inner = own(element, options)
  if (view === undefined || inner.length === 0 || headedBy(inner[0], view)) return inner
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

const sayCell = (options: BlockOptions) => (cell: Element) => cellText(cell, reader(options))

/** The elements with a Markdown form of their own; any other is read for the blocks inside it. */
const FORMS: ReadonlyMap<string, (element: Element, options: BlockOptions) => string[]> = new Map([
  ["ul", (element, options) => [list(element, reader(options))]],
  ["ol", (element, options) => [list(element, reader(options))]],
  ["dl", (element, options) => [definitions(element, reader(options))]],
  ["table", (element, options) => [tableOf(element, sayCell(options))]],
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
  if (looksLikeCode(element)) return [codeOf(element)]
  const form = FORMS.get(element.tagName)
  if (form !== undefined) return form(element, options)
  return [...blocks(element.childNodes, options), ...pictureOf(element, options)]
}

/** A line that opens a file of the change: some of them below each other are a list. */
const opensCode = (node: Node): boolean =>
  isElement(node) && node.tagName === "p" && attrOf(node, "data-ql-code") !== undefined

/** A sentence that explains drawn bars, beside a table whose bars stay behind. */
const EXPLAINS_BARS = /\bbars?\b/i

type Part = { text: string; row?: boolean; withoutBars?: boolean }

const standsAlone = (node: Node): node is Element =>
  isBlock(node) || (isElement(node) && viewOf(node) !== undefined)

function partsOf(element: Element, options: BlockOptions): Part[] {
  if (!isRead(element)) return []
  const withoutBars = element.tagName === "table" && hasDrawnColumn(element, sayCell(options))
  return block(element, options).map((text) => ({ text, row: opensCode(element), withoutBars }))
}

/** The lines that open files below each other, as the one list they are. */
function asList(parts: readonly Part[]): string[] {
  return parts.flatMap(({ text, row }, at) => {
    const beside = parts[at - 1]?.row || parts[at + 1]?.row
    return [row && beside ? `- ${text}` : text]
  })
}

/** Blocks one after the other; the words between two of them are a paragraph. */
export function blocks(nodes: readonly Node[], options: BlockOptions): string[] {
  const all: Part[] = []
  let line: Node[] = []
  const close = () => {
    all.push({ text: paragraph(line) })
    line = []
  }
  for (const node of nodes) {
    if (!standsAlone(node)) {
      line.push(node)
      continue
    }
    close()
    all.push(...partsOf(node, options))
  }
  close()
  const said = all.filter(({ text }) => text.trim() !== "")
  const parts = said.filter(
    ({ text }, at) =>
      !(said[at + 1]?.withoutBars && EXPLAINS_BARS.test(text) && !text.startsWith("#")),
  )
  const lines = asList(parts)
  return lines.reduce<string[]>((done, text, at) => {
    const last = done.length - 1
    if (parts[at]?.row && parts[at - 1]?.row) done[last] = `${done[last]}\n${text}`
    else done.push(text)
    return done
  }, [])
}
