// The texts of a page a person can change by hand: a heading, a paragraph with bold and links inside, a
// list item, a table cell, a caption, a button. Read from the source, never from the page as it runs, so
// what a script draws and what comes from the records (the proof rows, recorded pictures) is no text of
// this list. The page is told tag, words and position of each; it can name one, never a place in the file.

import { type DefaultTreeAdapterTypes as Html, parse } from "parse5"
import { tagsOf } from "../spans.ts"
import type { SourceRange, StyledTag } from "./source-style.ts"

/** An element inside a text: its words can change with it, or it stays as it is (`fixed`). */
export type UnitPart = { tag: string; fixed?: true }
export type PageUnit = {
  id: string
  tag: string
  /** All words of the element, spaces run together. */
  text: string
  /** Its place among the elements of the source with this tag and these words. */
  nth: number
  of: number
  parts: UnitPart[]
}

type PartSource = { fixed: boolean; range: SourceRange; inner: SourceRange | null }
export type UnitSource = {
  unit: PageUnit
  tag: StyledTag
  inner: SourceRange
  parts: PartSource[]
  /** The text nodes as they are written, so an untouched one keeps its own spelling. */
  texts: { value: string; raw: string }[]
  /** The heading over it, for the words the agent gets. */
  under: string
}

/** Longer than this is no line to change by hand. */
export const UNIT_TEXT_MAX = 4000
const UNITS_MAX = 3000

const ALWAYS_TEXT = new Set(
  "h1 h2 h3 h4 h5 h6 p li td th dt dd figcaption caption blockquote summary legend".split(" "),
)
const MAY_BE_TEXT = new Set("a button label span div small strong b em i cite q address".split(" "))
const INLINE = new Set(
  "a b strong i em u s small span code kbd mark sub sup abbr q cite".split(" "),
)
/** Nothing in these is a line of the page: code, forms, drawings, and text whose spaces count. */
const CLOSED = new Set(
  "style script noscript template textarea svg math head iframe object select pre".split(" "),
)

const attr = (element: Html.Element, name: string) =>
  element.attrs.find((each) => each.name === name)?.value
export const flatText = (text: string) => text.replace(/\s+/g, " ").trim()
const isElement = (node: Html.ChildNode): node is Html.Element => "tagName" in node
const isText = (node: Html.ChildNode): node is Html.TextNode => node.nodeName === "#text"
/** The rows QualityLayer writes from its records. */
const isRecord = (element: Html.Element) => attr(element, "data-ql-proof") !== undefined

/** Where its content stands; null for an element the parser made up or closed on its own. */
function innerOf(element: Html.Element, lenient: boolean): SourceRange | null {
  const at = element.sourceCodeLocation
  if (!at?.startTag || (!at.endTag && !lenient)) return null
  return { startOffset: at.startTag.endOffset, endOffset: at.endTag?.startOffset ?? at.endOffset }
}

class UnitReader {
  readonly parts: PartSource[] = []
  readonly tags: UnitPart[] = []
  readonly texts: UnitSource["texts"] = []
  /** Something in it has no place of its own in the source. */
  unclear = false
  words = false

  constructor(readonly html: string) {}

  read(parent: Html.ParentNode) {
    for (const node of parent.childNodes) {
      if (isText(node)) this.text(node)
      else if (isElement(node)) this.element(node)
    }
  }

  private text(node: Html.TextNode) {
    const at = node.sourceCodeLocation
    if (node.value.trim() !== "") this.words = true
    if (at) {
      const raw = this.html.slice(at.startOffset, at.endOffset)
      this.texts.push({ value: node.value, raw })
    } else this.unclear = true
  }

  private element(node: Html.Element) {
    const range = node.sourceCodeLocation
    if (!range) {
      this.unclear = true
      return
    }
    const inner = INLINE.has(node.tagName) ? innerOf(node, false) : null
    const fixed = inner === null
    if (fixed && INLINE.has(node.tagName)) this.unclear = true
    this.tags.push({ tag: node.tagName, ...(fixed ? { fixed: true as const } : {}) })
    this.parts.push({ fixed, range, inner })
    if (!fixed) this.read(node)
  }
}

const ownWords = (element: Html.Element) =>
  element.childNodes.some((node) => isText(node) && node.value.trim() !== "")

/** Whether the element is a line itself, or only holds lines. */
function isLine(element: Html.Element, read: UnitReader): boolean {
  if (read.unclear || !read.words) return false
  if (ownWords(element)) return ALWAYS_TEXT.has(element.tagName) || MAY_BE_TEXT.has(element.tagName)
  return ALWAYS_TEXT.has(element.tagName) && read.tags.every((part) => !part.fixed)
}

/** A page another file generates: a change here would be lost with its next build. */
export const isGenerated = (html: string) =>
  tagsOf(html, /<meta\b/i).some((tag) => /name=["']ql:source-digest["']/i.test(tag))

const mayBeLine = (element: Html.Element) =>
  ALWAYS_TEXT.has(element.tagName) || MAY_BE_TEXT.has(element.tagName)

class PageReader {
  readonly found: UnitSource[] = []
  private readonly same = new Map<string, number>()
  private under = ""

  constructor(readonly html: string) {}

  /** `inLine`: an element that only shapes words belongs to the line around it. */
  visit(parent: Html.ParentNode, inLine: boolean) {
    for (const node of parent.childNodes) {
      if (!isElement(node) || node.tagName === "head" || isRecord(node)) continue
      const within = inLine && INLINE.has(node.tagName)
      const isUnit = mayBeLine(node) && this.note(node, within)
      if (!CLOSED.has(node.tagName)) this.visit(node, isUnit || within)
    }
  }

  /** Counted whether it can change or not: the page counts its own elements the same way. */
  private note(node: Html.Element, within: boolean): boolean {
    const text = flatText(allWords(node))
    const key = `${node.tagName} ${text}`
    const nth = this.same.get(key) ?? 0
    this.same.set(key, nth + 1)
    if (within || text.length > UNIT_TEXT_MAX || this.found.length >= UNITS_MAX) return false
    const read = new UnitReader(this.html)
    read.read(node)
    return isLine(node, read) && this.keep(node, read, { text, nth })
  }

  private keep(node: Html.Element, read: UnitReader, { text, nth }: { text: string; nth: number }) {
    const tag = node.sourceCodeLocation?.startTag
    const inner = innerOf(node, true)
    if (!tag || !inner) return false
    if (/^h[1-3]$/.test(node.tagName)) this.under = text
    this.found.push({
      unit: {
        id: `text-${this.found.length + 1}`,
        tag: node.tagName,
        text,
        nth,
        of: 0,
        parts: read.tags,
      },
      tag: { ...tag, style: attr(node, "style") },
      inner,
      parts: read.parts,
      texts: read.texts,
      under: this.under,
    })
    return true
  }

  counted(): UnitSource[] {
    for (const { unit } of this.found) unit.of = this.same.get(`${unit.tag} ${unit.text}`) ?? 1
    return this.found
  }
}

function allWords(element: Html.Element): string {
  let words = ""
  for (const node of element.childNodes) {
    if (isText(node)) words += node.value
    else if (isElement(node)) words += allWords(node)
  }
  return words
}

/** The page's texts with their places in the source, in page order. */
export function pageUnits(html: string): UnitSource[] {
  if (isGenerated(html)) return []
  const reader = new PageReader(html)
  reader.visit(parse(html, { sourceCodeLocationInfo: true }), false)
  return reader.counted()
}
