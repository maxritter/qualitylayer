import { type DefaultTreeAdapterTypes as Html, parse } from "parse5"
import { isGenerated } from "./page-units.ts"
import { isPageStyle, type PageStyle, type StyledTag, withStyle } from "./source-style.ts"
import { stateName } from "./states.ts"

export type CanvasElement = {
  id: string
  tag: string
  text: string
  to?: string
  editable: boolean
  ordinal?: number
}
export type CanvasScreen = { id: string; title: string; state?: string; elements: CanvasElement[] }
type Location = { startOffset: number; endOffset: number }
const attr = (e: Html.Element, k: string) => e.attrs.find((a) => a.name === k)?.value
const literal = (e: Html.Element) =>
  e.childNodes.length === 1 && e.childNodes[0]?.nodeName === "#text"
    ? (e.childNodes[0] as Html.TextNode)
    : null
const flat = (v: string) => v.trim().replace(/\s+/g, " ").slice(0, 200)
const unsafe = new Set([
  "style",
  "script",
  "noscript",
  "template",
  "textarea",
  "svg",
  "math",
  "head",
  "iframe",
  "object",
  "select",
])
const validId = /^[A-Za-z][A-Za-z0-9_-]{0,159}$/
const SHOWN = /^(h[1-6]|a|button|p|span|label|strong|li|small|em|div)$/
const LANDMARKS = new Set(["section", "article", "main", "aside", "header", "footer"])
const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml"
const escapeText = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

/** What the element is part of: its screen, the state shown there, and the proof the records write. */
type Within = { screen: CanvasScreen; state: string | undefined; proof: boolean }

function headingIn(element: Html.Element): string | undefined {
  const headings = element.childNodes.flatMap((child) =>
    "tagName" in child && /^h[1-6]$/.test(child.tagName) ? [literal(child)?.value] : [],
  )
  return headings.find(Boolean)
}

/** Where a page's screens and texts stand in its source. */
class SourceIndex {
  readonly screens: CanvasScreen[] = []
  readonly locations = new Map<string, Location>()
  readonly tags = new Map<string, StyledTag>()
  readonly landmarks = new Map<number, string>()
  private readonly page: CanvasScreen = { id: "", title: "Full page", elements: [] }
  private readonly ordinals = new Map<string, number>()
  private readonly generated: boolean
  private count = 0

  constructor(html: string) {
    this.generated = isGenerated(html)
    const tree = parse(html, { sourceCodeLocationInfo: true })
    this.visit(tree, { screen: this.page, state: undefined, proof: false })
    if (this.page.elements.length || !this.screens.length) this.screens.unshift(this.page)
  }

  private visit(parent: Html.ParentNode, within: Within) {
    for (const el of parent.childNodes) {
      if (!("tagName" in el) || unsafe.has(el.tagName) || this.count >= 20000) continue
      this.count++
      const ordinal = this.ordinals.get(el.tagName) ?? 0
      this.ordinals.set(el.tagName, ordinal + 1)
      const state = stateName(attr(el, "data-ql-state")) ?? within.state
      const screen = this.screenOf(el, state) ?? within.screen
      const here = {
        screen,
        state,
        proof: within.proof || attr(el, "data-ql-proof") !== undefined,
      }
      this.element(el, here, ordinal)
      this.visit(el, here)
    }
  }

  private screenOf(el: Html.Element, state: string | undefined): CanvasScreen | undefined {
    const id = attr(el, "id") ?? ""
    const label = attr(el, "data-screen-label")
    const boundary = Boolean(label || attr(el, "data-ql-state")) || LANDMARKS.has(el.tagName)
    if (!boundary || !validId.test(id) || this.screens.length >= 200) return undefined
    const start = el.sourceCodeLocation?.startTag
    if (!label && start) this.landmarks.set(start.endOffset - 1, id)
    const title = flat(label || state || headingIn(el) || id)
    const screen = { id, title, ...(state ? { state } : {}), elements: [] }
    this.screens.push(screen)
    return screen
  }

  private element(el: Html.Element, { screen, proof }: Within, ordinal: number) {
    const node = literal(el)
    const text = flat(node?.value ?? attr(el, "aria-label") ?? "")
    if (!text || screen.elements.length >= 100 || !SHOWN.test(el.tagName)) return
    const id = `element-${this.count}`
    const tag = el.sourceCodeLocation?.startTag
    if (tag) this.tags.set(id, { ...tag, style: attr(el, "style") })
    const at = proof ? null : this.textAt(el, node)
    if (at) this.locations.set(id, at)
    const href = attr(el, "href")
    screen.elements.push({
      id,
      tag: el.tagName,
      ordinal,
      text: at && node ? node.value : text,
      editable: at !== null,
      ...(href?.startsWith("#") && validId.test(href.slice(1)) ? { to: href.slice(1) } : {}),
    })
  }

  private textAt(el: Html.Element, node: Html.TextNode | null): Location | null {
    if (this.generated || node === null || node.value.length > 500) return null
    return el.namespaceURI === HTML_NAMESPACE ? (node.sourceCodeLocation ?? null) : null
  }
}

/** Index source locations, never selectors or offsets supplied by the guest. Keep the rest of the file byte-identical. */
export const canvasIndex = (html: string) => new SourceIndex(html)

export function changeCanvasText(html: string, element: string, text: string) {
  const location = canvasIndex(html).locations.get(element)
  if (!location || !text.trim() || text.length > 500)
    throw Error("Select editable literal text or ask the agent to make a draft.")
  return html.slice(0, location.startOffset) + escapeText(text) + html.slice(location.endOffset)
}

export function changeCanvasStyle(html: string, element: string, property: string, value: string) {
  const index = canvasIndex(html)
  const tag = index.tags.get(element)
  const offered = property !== "padding-top" && isPageStyle(property, value)
  if (!offered || !tag || !index.locations.has(element))
    throw Error("Choose alignment or spacing on an editable element.")
  if (/url\(|["']/.test(tag.style ?? "")) throw Error("Use the source editor for a complex style.")
  return withStyle(html, tag, property as PageStyle, value)
}

/** Mark only source nodes in the sandbox copy. A script-created control with the
 * same text has no key. Guest data is never accepted as a source offset. */
export function markedCanvasSource(html: string) {
  const { tags, landmarks } = canvasIndex(html)
  const additions = new Map<number, string>()
  for (const [offset, label] of landmarks) additions.set(offset, ` data-screen-label="${label}"`)
  for (const [id, tag] of tags) {
    const end = tag.endOffset - 1
    if (tag.attrs?.["data-ql-canvas-key"]) continue
    additions.set(end, `${additions.get(end) ?? ""} data-ql-canvas-key="${id}"`)
  }
  const out: string[] = []
  let at = 0
  for (const [end, attribute] of [...additions.entries()].sort((a, b) => a[0] - b[0])) {
    if (end < at || html[end] !== ">") continue
    out.push(html.slice(at, end), attribute)
    at = end
  }
  return out.join("") + html.slice(at)
}
