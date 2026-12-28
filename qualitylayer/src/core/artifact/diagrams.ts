// Diagrams on a page. An agent writes `<pre class="mermaid">` with Mermaid's own text in it; whoever shows
// or exports the page draws it (the App in the browser, the server in a headless one) and puts the
// drawing in its place here. The page's file keeps the text, so a person, a reviewer and a pull request
// can read what the diagram says.

import { PAGE_DIAGRAM_COLOURS, PAGE_DIAGRAM_TONES } from "../docs/page-diagram-style.ts"
import { attrOf, type Element, elementsOf, escapeHtml, splice } from "../stop/splice.ts"
import { DIAGRAM_CLICKS, DIAGRAM_CLICKS_CSS } from "./diagram-clicks.ts"
import { mayHoldDiagram } from "./diagram-look.ts"

/** The text a drawn diagram was made from. */
export const DIAGRAM_SOURCE = "data-ql-diagram"

export const isDiagram = (element: Element): boolean =>
  /^(?:pre|div)$/.test(element.tagName) &&
  (attrOf(element, "class") ?? "").split(/\s+/).includes("mermaid")

/** A diagram's text from a page that was only parsed. */
export const diagramText = (element: Element): string =>
  element.childNodes
    .map((node) => {
      if (node.nodeName === "#text") return "value" in node ? node.value : ""
      return node.nodeName === "br" ? "<br/>" : "tagName" in node ? diagramText(node) : ""
    })
    .join("")

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", quot: '"', "#39": "'", amp: "&" }

/** Mermaid's text as it was written: `<br/>` in a label is part of it, and no element of the page. */
function sourceIn(html: string, element: Element): string {
  const at = element.sourceCodeLocation
  if (!at?.startTag || !at.endTag) return ""
  const lines = html
    .slice(at.startTag.endOffset, at.endTag.startOffset)
    .replace(/&(lt|gt|quot|#39|amp);/g, (_whole, name: string) => ENTITIES[name] ?? "")
    .split("\n")
  const indents = lines.filter((line) => line.trim() !== "").map((line) => line.search(/\S/))
  const indent = Math.min(...indents)
  return Number.isFinite(indent)
    ? lines
        .map((line) => line.slice(indent))
        .join("\n")
        .trim()
    : ""
}

type Found = { element: Element; source: string }

const diagramsOf = (html: string): Found[] =>
  mayHoldDiagram(html)
    ? elementsOf(html).flatMap((element) => {
        const source = isDiagram(element) ? sourceIn(html, element) : ""
        return source === "" ? [] : [{ element, source }]
      })
    : []

/** The diagrams a page still has to have drawn, each once. */
export const diagramsNamed = (html: string): string[] => [
  ...new Set(diagramsOf(html).map(({ source }) => source)),
]

const { light, dark } = PAGE_DIAGRAM_COLOURS
/** `more`: a tone needs a larger share of a dark ground to be seen as much as on a light one. */
const coloursOf = (theme: Record<keyof typeof light, string>, more: number): string =>
  [
    `--ql-d-more:${more}`,
    ...Object.entries(theme).map(([name, own]) => `--ql-d-${name}:var(--page-${name},${own})`),
  ].join(";")

/**
 * A diagram stands in the text's column with no box around it. It never gets smaller than three quarters
 * of its own size: past that it scrolls sideways, so its words stay readable. The page's own rules win
 * over the place it takes (`:where` weighs nothing).
 */
const AT = `:where([${DIAGRAM_SOURCE}],.ql-dc-card)`
const STYLE = [
  `<style>${AT}{${coloursOf(light, 1)};${PAGE_DIAGRAM_TONES.plain}}`,
  `:root[data-theme=dark] ${AT}{${coloursOf(dark, 1.3)}}`,
  `@media (prefers-color-scheme:dark){:root:not([data-theme=light]) ${AT}{${coloursOf(dark, 1.3)}}}`,
  `@supports (color:oklch(from red l c h)){${AT}{${PAGE_DIAGRAM_TONES.turned}}}`,
  `:where([${DIAGRAM_SOURCE}]){margin:20px 0;overflow-x:auto;white-space:normal}`,
  `[${DIAGRAM_SOURCE}]>svg{display:block;height:auto;max-width:max(100%,calc(var(--ql-d-width)*.75))}`,
  `@media print{[${DIAGRAM_SOURCE}]{break-inside:avoid}}`,
  `${DIAGRAM_CLICKS_CSS}</style>`,
].join("")

const widthOf = (svg: string): number =>
  Math.ceil(Number(/\bviewBox="[-\d.]+ [-\d.]+ ([\d.]+)/.exec(svg)?.[1] ?? 0))

function drawnHtml({ element, source }: Found, svg: string): string {
  const kept = element.attrs
    .map(({ name, value }) => {
      if (name === "style") return ""
      const own = name === "class" ? value.replace(/(^|\s)mermaid(?=\s|$)/g, "$1").trim() : value
      return name === "class" && own === "" ? "" : ` ${name}="${escapeHtml(own)}"`
    })
    .join("")
  const own = attrOf(element, "style")
  const style = `--ql-d-width:${widthOf(svg)}px${own ? `;${escapeHtml(own)}` : ""}`
  return `<div${kept} ${DIAGRAM_SOURCE}="${escapeHtml(source)}" style="${style}">${svg}</div>`
}

/** The page with its diagrams in their places; one that could not be drawn keeps its text. */
export function fillDiagrams(html: string, drawn: ReadonlyMap<string, string>): string {
  const edits = diagramsOf(html).flatMap((found) => {
    const at = found.element.sourceCodeLocation
    const drawing = drawn.get(found.source)
    if (!at || drawing === undefined) return []
    return [{ from: at.startOffset, to: at.endOffset, text: drawnHtml(found, drawing) }]
  })
  return edits.length === 0 ? html : `${splice(html, edits)}${STYLE}${DIAGRAM_CLICKS}`
}
