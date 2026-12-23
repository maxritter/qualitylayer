import { type DefaultTreeAdapterTypes as Html, parse, serialize } from "parse5"
import { defaultState, stateName } from "../core/artifact/states.ts"
import type { ExportInput, ExportPage } from "../core/export/types.ts"
import { pictureProblem } from "../core/plan-export-picture.ts"
import type { Ctx } from "../ctx.ts"
import { withoutBridge } from "./artifact-bridge.ts"
import { documentBody, renderPagePictures } from "./export-files-html.ts"
import { escapeHtml, type suppliedAssets } from "./export-files-validate.ts"
import { runsScripts } from "./export-live.ts"

function hasContent(node: Html.Node): boolean {
  if (node.nodeName === "#text") return Boolean((node as Html.TextNode).value.trim())
  if ("tagName" in node) {
    if (
      ["script", "style", "template", "noscript", "head", "title"].includes(node.tagName) ||
      node.attrs.some((a) => a.name === "hidden")
    )
      return false
    if (["img", "svg", "video", "input"].includes(node.tagName)) return true
  }
  return "childNodes" in node && node.childNodes.some(hasContent)
}

/** What the person reads beside an export in which some pages could only be a picture. */
function pictureWarning(pages: readonly ExportPage[]): string | undefined {
  if (pages.length === 0) return undefined
  const named = pages.map((page) => `“${page.title}”`).join(", ")
  const [verb, noun, object] =
    pages.length === 1 ? ["draws", "a picture", "it"] : ["draw", "pictures", "them"]
  return `${named} ${verb} on a canvas, so this PDF holds ${noun} of ${object} with no selectable text.`
}

const attr = (node: Html.Element, name: string) => node.attrs.find((a) => a.name === name)?.value

function fail(): never {
  throw Error("Open the design and select an available section and state.")
}

function elementsOf(tree: Html.ParentNode): Html.Element[] {
  return tree.childNodes.flatMap((node) => ("tagName" in node ? [node, ...elementsOf(node)] : []))
}

const stateOf = (node: Html.Element) => stateName(attr(node, "data-ql-state"))

function findSection(nodes: Html.Element[], section: string): Html.Element {
  const ids = nodes.filter((n) => attr(n, "id") === section)
  const matches = ids.length ? ids : nodes.filter((n) => attr(n, "data-screen-label") === section)
  const [found] = matches
  return found && matches.length === 1 ? found : fail()
}

/** Shows only the section and its ancestors; returns the state they stand in, or the one asked for. */
function isolateSection(section: Html.Element, asked: string | undefined): string | undefined {
  let selected = asked
  let current: Html.Element | undefined = section
  while (current && current.tagName !== "body") {
    const shown: Html.Element = current
    const state = stateOf(shown)
    if (state && selected && selected !== state) fail()
    selected ??= state
    shown.attrs = shown.attrs.filter((a) => a.name !== "hidden")
    const parent: Html.ParentNode | null = shown.parentNode
    if (!parent) break
    parent.childNodes = parent.childNodes.filter(
      (node) => node === shown || ("tagName" in node && node.tagName === "style"),
    )
    current = "tagName" in parent ? parent : undefined
  }
  return selected
}

function showState(states: Html.Element[], selected: string | undefined): void {
  for (const node of states) {
    if (stateOf(node) === selected)
      node.attrs = node.attrs.filter((a) => !["hidden", "data-ql-state-off"].includes(a.name))
    else if (node.parentNode)
      node.parentNode.childNodes = node.parentNode.childNodes.filter((child) => child !== node)
  }
}

/** Preserve text and links from static designs. Keep ancestor styles, exclude
 * siblings of the requested section, and never fall back to another state. */
function staticSelection(html: string, page: ExportPage) {
  const tree = parse(html)
  const nodes = elementsOf(tree)
  const states = nodes.filter((n) => stateOf(n))
  let selected = page.section
    ? isolateSection(findSection(nodes, page.section), page.state)
    : page.state
  selected ??= defaultState(states.map(stateOf))
  if (selected && !states.some((n) => stateOf(n) === selected)) fail()
  showState(states, selected)
  if (!hasContent(tree)) fail()
  return serialize(tree)
}

/** A page with scripts shows what they drew; one without them is its own source. */
function prepareDesign(page: ExportPage): { page: ExportPage; drawn: boolean } {
  if (page.kind === "document") return { page, drawn: false }
  const html = withoutBridge(page.html)
  if (runsScripts(page)) return { page: { ...page, html }, drawn: true }
  if (page.section || page.state || /\sdata-ql-state\s*=/i.test(html))
    return { page: { ...page, html: staticSelection(html, page) }, drawn: false }
  return { page, drawn: false }
}

const nothingCaptured = (page: ExportPage) =>
  `Could not capture “${page.title}”. Open the design and check the selected state.`

/** What a drawn page shows, as text; undefined when only a picture can hold it. */
function drawnText(page: ExportPage, html: string): string | undefined {
  if (!html || /<canvas[\s>]/i.test(html)) return undefined
  const chosen = page.section || page.state || /\sdata-ql-state\s*=/i.test(html)
  const shown = chosen ? staticSelection(html, page) : html
  return hasContent(parse(shown)) ? shown : undefined
}

/** A drawn page as text, or as a picture when only that can hold it. */
type Drawn = { text: string } | { picture: Uint8Array }

/** Pages with scripts, drawn in the same isolated, bounded batch as a PNG export. Their scripts never
 * run in a printed document. A long page is no problem as text; only a picture has a size limit. */
async function drawPages(
  ctx: Ctx,
  input: ExportInput,
  pages: ExportPage[],
  assets: ReturnType<typeof suppliedAssets>,
): Promise<Drawn[]> {
  if (pages.length === 0) return []
  const texts: (string | undefined)[] = []
  const pictures = await renderPagePictures(ctx, { ...input, pages }, assets, (index, html) => {
    const page = pages[index]
    texts[index] = page && drawnText(page, html)
    return texts[index] !== undefined
  }).catch((cause: unknown) => {
    const blank = cause instanceof Error && cause.message.includes("did not render visible content")
    throw blank ? Error("A page shows nothing, so there is nothing to export.") : cause
  })
  return pictures.map((picture, index) => {
    const text = texts[index]
    return text === undefined ? { picture } : { text }
  })
}

export async function designBodies(
  ctx: Ctx,
  input: ExportInput,
  assets: ReturnType<typeof suppliedAssets>,
): Promise<{ bodies: string; warning?: string }> {
  const prepared = input.pages.map(prepareDesign)
  const drawn = await drawPages(
    ctx,
    input,
    prepared.filter((x) => x.drawn).map((x) => x.page),
    assets,
  )
  const pictured: ExportPage[] = []
  let next = 0
  const bodies = prepared.map(({ page, drawn: needsDrawing }, index) => {
    if (!needsDrawing) return documentBody(page, assets, index)
    const result = drawn[next++]
    if (result && "text" in result) return documentBody({ ...page, html: result.text }, [], index)
    if (!result || pictureProblem(result.picture)) throw Error(nothingCaptured(page))
    pictured.push(page)
    const html = `<img alt="${escapeHtml(page.title)}" src="data:image/png;base64,${Buffer.from(result.picture).toString("base64")}">`
    return documentBody({ ...page, html }, [], index)
  })
  const warning = pictureWarning(pictured)
  return { bodies: bodies.join(""), ...(warning ? { warning } : {}) }
}
