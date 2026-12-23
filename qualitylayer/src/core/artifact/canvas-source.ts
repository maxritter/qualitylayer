import { type DefaultTreeAdapterTypes as Html, parse } from "parse5"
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
const escapeText = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

/** Index source locations, never selectors or offsets supplied by the guest. Keep the rest of the file byte-identical. */
export function canvasIndex(html: string) {
  const tree = parse(html, { sourceCodeLocationInfo: true })
  const generated = /<meta\b[^>]*name=["']ql:source-digest["']/i.test(html)
  const screens: CanvasScreen[] = []
  const page: CanvasScreen = { id: "", title: "Full page", elements: [] }
  const locations = new Map<string, Location>()
  const tags = new Map<string, Location & { attrs?: Record<string, Location>; style?: string }>()
  const ordinals = new Map<string, number>()
  const landmarks = new Map<number, string>()
  let count = 0
  function visit(parent: Html.ParentNode, current: CanvasScreen, owner?: string) {
    for (const el of parent.childNodes) {
      if (!("tagName" in el) || unsafe.has(el.tagName) || count >= 20000) continue
      count++
      const ordinal = ordinals.get(el.tagName) ?? 0
      ordinals.set(el.tagName, ordinal + 1)
      const id = attr(el, "id") ?? "",
        label = attr(el, "data-screen-label"),
        state = stateName(attr(el, "data-ql-state")) ?? owner
      const boundary =
        label ||
        attr(el, "data-ql-state") ||
        (["section", "article", "main", "aside", "header", "footer"].includes(el.tagName) ? id : "")
      let screen = current
      if (boundary && validId.test(id) && screens.length < 200) {
        screen = {
          id,
          title: flat(
            label ||
              state ||
              el.childNodes
                .flatMap((child) =>
                  "tagName" in child && /^h[1-6]$/.test(child.tagName)
                    ? [literal(child)?.value]
                    : [],
                )
                .find(Boolean) ||
              id,
          ),
          ...(state ? { state } : {}),
          elements: [],
        }
        if (!label && el.sourceCodeLocation?.startTag)
          landmarks.set(el.sourceCodeLocation.startTag.endOffset - 1, id)
        screens.push(screen)
      }
      const node = literal(el)
      const text = flat(node?.value ?? attr(el, "aria-label") ?? "")
      const loc = node?.sourceCodeLocation
      if (
        text &&
        screen.elements.length < 100 &&
        /^(h[1-6]|a|button|p|span|label|strong|li|small|em|div)$/.test(el.tagName)
      ) {
        const key = `element-${count}`
        const tag = el.sourceCodeLocation?.startTag
        if (tag) tags.set(key, { ...tag, style: attr(el, "style") })
        const href = attr(el, "href")
        if (
          loc &&
          !generated &&
          node &&
          node.value.length <= 500 &&
          el.namespaceURI === "http://www.w3.org/1999/xhtml"
        )
          locations.set(key, loc)
        screen.elements.push({
          id: key,
          tag: el.tagName,
          ordinal,
          text: locations.has(key) && node ? node.value : text,
          editable: locations.has(key),
          ...(href?.startsWith("#") && validId.test(href.slice(1)) ? { to: href.slice(1) } : {}),
        })
      }
      visit(el, screen, state)
    }
  }
  visit(tree, page)
  if (page.elements.length || !screens.length) screens.unshift(page)
  return { screens, locations, tags, landmarks }
}

export function changeCanvasText(html: string, element: string, text: string) {
  const location = canvasIndex(html).locations.get(element)
  if (!location || !text.trim() || text.length > 500)
    throw Error("Select editable literal text or ask the agent to make a draft.")
  return html.slice(0, location.startOffset) + escapeText(text) + html.slice(location.endOffset)
}

export function changeCanvasStyle(html: string, element: string, property: string, value: string) {
  const allowed =
    property === "text-align"
      ? ["left", "center", "right"].includes(value)
      : property === "margin-top" && /^(?:0|[1-9]\d?|1[0-9]{2}|200)px$/.test(value)
  const index = canvasIndex(html)
  const tag = index.tags.get(element)
  if (!allowed || !tag || !index.locations.has(element))
    throw Error("Choose alignment or spacing on an editable element.")
  const old = tag.attrs?.style
  const prior = tag.style ?? ""
  const style = prior
    .split(";")
    .filter((rule) => rule.split(":")[0]?.trim().toLowerCase() !== property)
    .filter(Boolean)
  if (prior.includes("url(") || prior.includes("'") || prior.includes('"'))
    throw Error("Use the source editor for a complex style.")
  style.push(`${property}:${value}`)
  const attribute = ` style="${escapeText(style.join(";"))}"`
  return (
    html.slice(0, old?.startOffset ?? tag.endOffset - 1) +
    attribute +
    html.slice(old?.endOffset ?? tag.endOffset - 1)
  )
}

/** Mark only source nodes in the sandbox copy. A script-created control with the
 * same text has no key. Guest data is never accepted as a source offset. */
export function markedCanvasSource(html: string) {
  const { tags, landmarks } = canvasIndex(html)
  const additions = new Map<number, string>()
  for (const [offset, label] of landmarks)
    additions.set(offset, ' data-screen-label="' + label + '"')
  for (const [id, tag] of tags) {
    const end = tag.endOffset - 1
    if (tag.attrs?.["data-ql-canvas-key"]) continue
    additions.set(end, (additions.get(end) ?? "") + ' data-ql-canvas-key="' + id + '"')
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
