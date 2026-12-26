// Reading a drawn page's elements for its words: what a person sees, and nothing else.

import { type DefaultTreeAdapterTypes as Html, parse } from "parse5"
import { defaultState, stateName } from "../artifact/states.ts"

export type Element = Html.Element
export type Node = Html.ChildNode

export const isElement = (node: Node): node is Element => "tagName" in node
export const textOf = (node: Node): string =>
  node.nodeName === "#text" ? (node as Html.TextNode).value : ""

export const attrOf = (element: Element, name: string): string | undefined =>
  element.attrs.find((attr) => attr.name === name)?.value

/** No words of the page: code, drawings, and the controls that work it. */
const SILENT = new Set([
  "script",
  "style",
  "template",
  "noscript",
  "svg",
  "canvas",
  "iframe",
  "video",
  "audio",
  "img",
  "button",
  "input",
  "select",
  "textarea",
  "head",
])

const BLOCK = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "details",
  "div",
  "dl",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "summary",
  "table",
  "ul",
])

/** One alternative of a switch, by the caption the page gives it: `Before`, `Built`. */
export const viewOf = (element: Element): string | undefined =>
  attrOf(element, "data-ql-view")?.replace(/\s+/g, " ").trim() || undefined

/** A control with its words: `[x] Outline what is new` works the page and says nothing about it. */
const worksThePage = (element: Element): boolean =>
  element.tagName === "label" &&
  element.childNodes.some((child) => isElement(child) && child.tagName === "input")

/** The light and dark switch an exported page carries. */
const isThemeSwitch = (element: Element): boolean =>
  attrOf(element, "data-ql-theme-toggle") !== undefined

/** The section QualityLayer fills with the proof; what an agent typed there counts for nothing. */
export const isProof = (element: Element): boolean => attrOf(element, "data-ql-proof") !== undefined

/** `<i>` with a sign or a number in it: an icon, or the pin that ties a sentence to a picture. */
const isPin = (element: Element): boolean =>
  element.tagName === "i" && element.childNodes.map(textOf).join("").trim().length <= 2

/** Whether a person sees an element's words. A hidden view of a switch counts: exports show every one. */
export function isShown(element: Element): boolean {
  if (SILENT.has(element.tagName) || worksThePage(element) || isThemeSwitch(element)) return false
  if (attrOf(element, "data-ql-state-off") !== undefined) return false
  if (element.tagName === "dialog" && attrOf(element, "open") === undefined) return false
  return (
    viewOf(element) !== undefined ||
    (attrOf(element, "hidden") === undefined && attrOf(element, "aria-hidden") !== "true")
  )
}

/** Whether an element's words are part of the page's text. */
export const isRead = (element: Element): boolean => isShown(element) && !isPin(element)

const holdsBlock = (element: Element): boolean =>
  element.childNodes.some(
    (child) => isElement(child) && (BLOCK.has(child.tagName) || holdsBlock(child)),
  )

/** Whether an element stands on lines of its own: a block, or something that holds one. */
export const isBlock = (node: Node): node is Element =>
  isElement(node) && (BLOCK.has(node.tagName) || holdsBlock(node))

export const isHeading = (element: Element): boolean => /^h[1-6]$/.test(element.tagName)

/** A page that declares states shows one at a time: the one asked for, else its first. */
function onlyOneState(body: Element, asked: string | undefined): Element {
  const stateOf = (element: Element) => stateName(attrOf(element, "data-ql-state"))
  const shown = asked ?? defaultState(within(body).map(stateOf))
  if (shown === undefined) return body
  const prune = (parent: Element) => {
    parent.childNodes = parent.childNodes.filter((node) => {
      if (!isElement(node)) return true
      const state = stateOf(node)
      if (state !== undefined && state !== shown) return false
      prune(node)
      return true
    })
  }
  prune(body)
  return body
}

/** The page's body, as it opens or in the state asked for. */
export function bodyOf(html: string, state?: string): Element | null {
  const root = parse(html).childNodes.find(
    (node): node is Element => isElement(node) && node.tagName === "html",
  )
  const body = root?.childNodes.find(
    (node): node is Element => isElement(node) && node.tagName === "body",
  )
  return body ? onlyOneState(body, state) : null
}

/** Every element under `parent` in the order it stands. */
export const within = (parent: Element): Element[] =>
  parent.childNodes.flatMap((node) => (isElement(node) ? [node, ...within(node)] : []))

/** The same without what is not read, and all that stands inside it. */
export const readWithin = (parent: Element): Element[] =>
  parent.childNodes.flatMap((node) =>
    isElement(node) && isRead(node) ? [node, ...readWithin(node)] : [],
  )
