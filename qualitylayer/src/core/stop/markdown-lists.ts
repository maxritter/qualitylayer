// What stands inside a list, a definition or a cell of a drawn page, as Markdown on its item's line.

import { lineOf } from "./markdown-inline.ts"
import {
  attrOf,
  type Element,
  isBlock,
  isElement,
  isHeading,
  isRead,
  type Node,
  readWithin,
  viewOf,
} from "./markdown-nodes.ts"

const indented = (text: string, by: string): string => text.replace(/\n(?!\n|$)/g, `\n${by}`)

/** How a block inside an item reads: what `markdown-blocks.ts` makes of it. */
type ReadBlock = (element: Element) => string[]

/** An item as it is read: what leads its line, what stands below it, and the words not yet in either. */
type Item = { lead: string[]; below: string[]; line: Node[] }

function endLine(into: Item): void {
  const text = lineOf(into.line, "markdown")
  if (text !== "") into.lead.push(text)
  into.line = []
}

/** A heading leads its line: `**Count:** Runs beside today's billing.` */
function leadingHeading(element: Element): string[] {
  const text = lineOf(element.childNodes, "plain")
  return text === "" ? [] : [`**${text}${/[.!?:]$/.test(text) ? "" : ":"}**`]
}

const standsBelow = (element: Element): boolean =>
  viewOf(element) !== undefined || /^(?:ul|ol|dl|pre|table|blockquote)$/.test(element.tagName)

function takeBlock(element: Element, into: Item, read: ReadBlock): void {
  if (standsBelow(element)) into.below.push(...read(element))
  else if (isHeading(element)) into.lead.push(...leadingHeading(element))
  else takeNodes(element.childNodes, into, read)
}

function takeNodes(nodes: readonly Node[], into: Item, read: ReadBlock): void {
  for (const node of nodes) {
    if (!isBlock(node)) {
      into.line.push(node)
      continue
    }
    endLine(into)
    if (isRead(node)) takeBlock(node, into, read)
  }
  endLine(into)
}

/** Blocks inside a list item or a cell, on its line as far as they fit there. */
function item(element: Element, read: ReadBlock): string {
  const into: Item = { lead: [], below: [], line: [] }
  takeNodes(element.childNodes, into, read)
  return [into.lead.join(" "), ...into.below].filter(Boolean).join("\n")
}

export function list(element: Element, read: ReadBlock): string {
  let number = Number.parseInt(attrOf(element, "start") ?? "1", 10) || 1
  return element.childNodes
    .flatMap((node) => {
      if (!isElement(node) || !isRead(node)) return []
      const text = item(node, read)
      if (text === "") return []
      const mark = element.tagName === "ol" ? `${number++}. ` : "- "
      return [`${mark}${indented(text, " ".repeat(mark.length))}`]
    })
    .join("\n")
}

/** A cell on one line; a hidden one says nothing and keeps its column. */
export const cellText = (cell: Element, read: ReadBlock): string =>
  isRead(cell)
    ? item(cell, read)
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join(" ")
    : ""

/** `dt` and `dd` pairs, also inside the `div`s a page groups them with. */
export function definitions(element: Element, read: ReadBlock): string {
  const lines: string[] = []
  for (const each of readWithin(element)) {
    if (each.tagName === "dt") lines.push(`- **${lineOf(each.childNodes, "plain")}:**`)
    else if (each.tagName === "dd") {
      const text = indented(item(each, read), "  ")
      if (lines.length === 0) lines.push(`- ${text}`)
      else lines[lines.length - 1] += ` ${text}`
    }
  }
  return lines.join("\n")
}
