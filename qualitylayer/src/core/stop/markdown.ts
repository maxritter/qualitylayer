// A drawn page as text. The pull request, the commit message, the Jira summary, a terminal and the
// Markdown export all take their words from the page the person approved, so there is one reader of
// it. It reads the HTML itself, without a browser: headings, paragraphs, lists, tables and code.
// Drawings have no words; the alternatives of a switch (`data-ql-view`) all come, each with its caption.

import { lineOf, rawText } from "./markdown-inline.ts"
import {
  attrOf,
  bodyOf,
  type Element,
  isBlock,
  isElement,
  isHeading,
  isRead,
  type Node,
  readWithin,
  viewOf,
  within,
} from "./markdown-nodes.ts"
import { tableOf } from "./markdown-table.ts"

export type PageSection = { id: string; label: string }

type PageOptions = {
  /** The page's own title (its first `h1`), left out where the reader has one, as a pull request does. */
  title?: boolean
  /** What QualityLayer writes into the page about its proof; left out where only the page's own words count. */
  proof?: boolean
  /** The level of the heading this text goes under; its own headings then start below it. */
  under?: number
  /** Only this part: a section's id or its label. */
  part?: string
  /** The state to read of a page that declares some; its first without one. */
  state?: string
  /** The picture that stands for a section's drawing, as an address; null where it has none. */
  picture?: (section: PageSection) => string | null
}
type Options = Pick<PageOptions, "picture" | "under"> & { without: readonly Element[] }

/** The section QualityLayer fills with the proof; what an agent typed there counts for nothing. */
const isProof = (element: Element): boolean => attrOf(element, "data-ql-proof") !== undefined

const paragraph = (nodes: readonly Node[]): string =>
  // A line that starts like a list or a heading is a sentence here.
  lineOf(nodes, "markdown").replace(/^(#{1,6}|[-+>]|\d+[.)])(?=\s)/, (mark) =>
    /^\d/.test(mark) ? `${mark.slice(0, -1)}\\${mark.slice(-1)}` : `\\${mark}`,
  )

const indented = (text: string, by: string): string => text.replace(/\n(?!\n|$)/g, `\n${by}`)

/** Blocks inside a list item or a cell: a heading leads its line, `**Count:** Runs beside today's billing.` */
function item(element: Element, options: Options): string {
  const lead: string[] = []
  const below: string[] = []
  let line: Node[] = []
  const close = () => {
    const text = lineOf(line, "markdown")
    if (text !== "") lead.push(text)
    line = []
  }
  const visit = (nodes: readonly Node[]) => {
    for (const node of nodes) {
      if (!isBlock(node)) {
        line.push(node)
        continue
      }
      close()
      if (!isRead(node)) continue
      const view = viewOf(node)
      if (view !== undefined || /^(?:ul|ol|dl|pre|table|blockquote)$/.test(node.tagName))
        below.push(...block(node, options))
      else if (isHeading(node)) {
        const text = lineOf(node.childNodes, "plain")
        if (text !== "") lead.push(`**${text}${/[.!?:]$/.test(text) ? "" : ":"}**`)
      } else visit(node.childNodes)
    }
    close()
  }
  visit(element.childNodes)
  return [lead.join(" "), ...below].filter(Boolean).join("\n")
}

function list(element: Element, options: Options): string {
  let number = Number.parseInt(attrOf(element, "start") ?? "1", 10) || 1
  return element.childNodes
    .flatMap((node) => {
      if (!isElement(node) || !isRead(node)) return []
      const text = item(node, options)
      if (text === "") return []
      const mark = element.tagName === "ol" ? `${number++}. ` : "- "
      return [`${mark}${indented(text, " ".repeat(mark.length))}`]
    })
    .join("\n")
}

/** A cell on one line; a hidden one says nothing and keeps its column. */
const cellText = (cell: Element, options: Options): string =>
  isRead(cell)
    ? item(cell, options)
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join(" ")
    : ""

/** `dt` and `dd` pairs, also inside the `div`s a page groups them with. */
function definitions(element: Element, options: Options): string {
  const lines: string[] = []
  for (const each of readWithin(element)) {
    if (each.tagName === "dt") lines.push(`- **${lineOf(each.childNodes, "plain")}:**`)
    else if (each.tagName === "dd") {
      const text = indented(item(each, options), "  ")
      if (lines.length === 0) lines.push(`- ${text}`)
      else lines[lines.length - 1] += ` ${text}`
    }
  }
  return lines.join("\n")
}

function code(element: Element): string {
  const text = rawText(element).replace(/^\n/, "").trimEnd()
  if (text.trim() === "") return ""
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = "`".repeat(longest + 1)
  return `${fence}\n${text}\n${fence}`
}

/** What a page draws and words cannot say: a picture, a chart, a screen, a bar. */
const draws = (element: Element): boolean => {
  if (viewOf(element) !== undefined) return true
  if (attrOf(element, "aria-hidden") === "true") return false
  if (/^(?:img|svg|canvas|video|button|input|select)$/.test(element.tagName)) return true
  if (attrOf(element, "role") === "img") return true
  return element.childNodes.length === 0 && attrOf(element, "style") !== undefined
}

/** The page's body, or the part of it that is asked for. */
function rootOf(
  html: string,
  { part, state }: Pick<PageOptions, "part" | "state">,
): Element | null {
  const body = bodyOf(html, state)
  if (body === null || part === undefined) return body
  const all = within(body)
  return (
    all.find((each) => attrOf(each, "id") === part) ??
    all.find((each) => attrOf(each, "data-screen-label") === part) ??
    null
  )
}

const sectionOf = (element: Element): PageSection | null => {
  const id = attrOf(element, "id")?.trim()
  const label = attrOf(element, "data-screen-label")?.trim()
  return id && label ? { id, label } : null
}

/** What a page draws: the sections that hold a drawing, and whether one stands outside all of them. */
type Drawings = { sections: PageSection[]; loose: boolean }

/** Where a Markdown export needs pictures, in the whole page or in one part of it. */
export function drawings(html: string, asked: Pick<PageOptions, "part" | "state"> = {}): Drawings {
  const root = rootOf(html, asked)
  if (root === null) return { sections: [], loose: false }
  const sections: PageSection[] = []
  let loose = false
  // The innermost section holds the drawing; one around several others would show it twice.
  const visit = (parent: Element, inside: PageSection | null) => {
    for (const node of parent.childNodes) {
      if (!isElement(node)) continue
      const section = sectionOf(node) ?? inside
      if (draws(node)) {
        if (section === null) loose = true
        else if (!sections.some(({ id }) => id === section.id)) sections.push(section)
      } else visit(node, section)
    }
  }
  visit(root, sectionOf(root))
  return { sections, loose }
}

function pictureOf(element: Element, options: Options): string[] {
  const section = options.picture === undefined ? null : sectionOf(element)
  const source = section === null ? null : options.picture?.(section)
  return section !== null && source
    ? [`![${section.label.replace(/[[\]\\]/g, "")}](${source})`]
    : []
}

function block(element: Element, options: Options): string[] {
  if (options.without.includes(element)) return []
  const view = viewOf(element)
  const inner = own(element, options)
  if (view === undefined || inner.length === 0) return inner
  return [`**${view}**`, ...inner]
}

function own(element: Element, options: Options): string[] {
  if (isHeading(element)) {
    const own = Number(element.tagName.slice(1))
    const level = options.under ? Math.min(6, options.under + Math.max(1, own - 1)) : own
    const text = lineOf(element.childNodes, "markdown").replaceAll("**", "")
    return text === "" ? [] : [`${"#".repeat(level)} ${text}`]
  }
  switch (element.tagName) {
    case "ul":
    case "ol":
      return [list(element, options)]
    case "dl":
      return [definitions(element, options)]
    case "table":
      return [tableOf(element, (cell) => cellText(cell, options))]
    case "pre":
      return [code(element)]
    case "blockquote":
      return [`> ${blocks(element.childNodes, options).join("\n\n").replaceAll("\n", "\n> ")}`]
    case "summary":
      return [`**${lineOf(element.childNodes, "plain")}**`]
    default:
      return [...blocks(element.childNodes, options), ...pictureOf(element, options)]
  }
}

/** Blocks one after the other; the words between two of them are a paragraph. */
function blocks(nodes: readonly Node[], options: Options): string[] {
  const parts: string[] = []
  let line: Node[] = []
  const close = () => {
    parts.push(paragraph(line))
    line = []
  }
  for (const node of nodes) {
    if (!isBlock(node) && !(isElement(node) && viewOf(node) !== undefined)) {
      line.push(node)
      continue
    }
    close()
    if (isRead(node as Element)) parts.push(...block(node as Element, options))
  }
  close()
  return parts.filter((part) => part.trim() !== "")
}

/** A drawn page as Markdown; empty for a page without words. */
export function pageMarkdown(
  html: string,
  { title = true, proof = true, under, picture, ...asked }: PageOptions = {},
): string {
  const root = rootOf(html, asked)
  if (root === null) return ""
  const all = within(root)
  const heading = title ? undefined : all.find((each) => each.tagName === "h1")
  const text = blocks([root], {
    ...(picture ? { picture } : {}),
    ...(under ? { under } : {}),
    without: [...(heading ? [heading] : []), ...(proof ? [] : all.filter(isProof))],
  }).join("\n\n")
  return text === "" ? "" : `${text}\n`
}

/** Each block with its heading level: 0 for all that is no heading, code with a `#` line included. */
function levels(text: string): { block: string; level: number }[] {
  let code = false
  return text.split("\n\n").map((block) => {
    const inside = code
    for (const line of block.split("\n")) if (/^`{3,}/.test(line)) code = !code
    return { block, level: inside ? 0 : (/^(#{1,6}) /.exec(block)?.[1]?.length ?? 0) }
  })
}

/** Without the headings nothing stands under: a section that held only pictures leaves its name. */
function withoutBareHeadings(text: string): string {
  const kept: { block: string; level: number }[] = []
  for (const each of levels(text).reverse()) {
    const below = kept.at(-1)
    const bare = below === undefined || (below.level > 0 && below.level <= each.level)
    if (each.level === 0 || !bare) kept.push(each)
  }
  return kept
    .reverse()
    .map(({ block }) => block)
    .join("\n\n")
}

/**
 * What the page itself says, without its title and its proof; empty for a page that has no more than
 * headings, as one whose words only its scripts write.
 */
export function pageStory(html: string, options: Pick<PageOptions, "under"> = {}): string {
  const text = withoutBareHeadings(pageMarkdown(html, { ...options, title: false, proof: false }))
  return text.split("\n").some((line) => line !== "" && !/^#{1,6} /.test(line)) ? text : ""
}

/** A paragraph, or a plain container a page uses as one. */
const isParagraph = (element: Element): boolean =>
  element.tagName === "p" ||
  (/^(?:div|section|header|main|article)$/.test(element.tagName) &&
    !element.childNodes.some(isBlock))

/** The page's own prose: one side of a comparison, told alone, would pass for what the change does. */
const isProse = (element: Element): boolean =>
  isRead(element) && !isProof(element) && viewOf(element) === undefined

const compares = (element: Element): boolean =>
  within(element).some((each) => viewOf(each) !== undefined)

function firstParagraphs(body: Element): string[] {
  const found: string[] = []
  const visit = (parent: Element) => {
    for (const node of parent.childNodes) {
      if (!isElement(node) || !isProse(node)) continue
      if (isParagraph(node) && !compares(node)) found.push(lineOf(node.childNodes, "plain"))
      else visit(node)
    }
  }
  visit(body)
  return found.filter((text) => text !== "")
}

/**
 * What the page says first: its opening paragraph, in plain words. A short line above the title (a date,
 * the task's name) is not it.
 */
export function pageLead(html: string): string {
  const body = bodyOf(html)
  if (body === null) return ""
  const paragraphs = firstParagraphs(body)
  return paragraphs.find((text) => text.length >= 40) ?? paragraphs[0] ?? ""
}
