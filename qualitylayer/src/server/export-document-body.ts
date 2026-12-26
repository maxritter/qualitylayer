// One exported page as a section of the document: its own styles scoped to it, its pictures embedded.
import { type DefaultTreeAdapterTypes as Html, parse, serialize } from "parse5"
import { prepareSharedArtifact } from "../core/artifact/inert.ts"
import { darkLookOf } from "../core/export/theme-toggle.ts"
import type { ExportPage } from "../core/export/types.ts"
import { withoutBridge } from "./artifact-bridge.ts"
import { readableFigures } from "./export-figures.ts"
import { escapeHtml, pngSize, type suppliedAssets } from "./export-files-validate.ts"
import { attrOf, replaceLiveComponentFrames } from "./export-live-frames.ts"
import { pageSheet } from "./export-page-sheet.ts"

export type SuppliedAsset = ReturnType<typeof suppliedAssets>[number]

function cellText(node: Html.ChildNode): string {
  if (node.nodeName === "#text") return (node as Html.TextNode).value
  return "childNodes" in node ? node.childNodes.map(cellText).join("") : ""
}

function decorateElement(node: Html.Element, assets: SuppliedAsset[]): void {
  if (node.tagName === "td" || node.tagName === "th") {
    node.attrs = node.attrs.filter((attr) => attr.name !== "data-export-short-cell")
    if (/^\S{1,24}$/u.test(cellText(node).trim()))
      node.attrs.push({ name: "data-export-short-cell", value: "" })
  }
  const src = node.attrs.find((attr) => attr.name === "src")
  if (!src) return
  const asset = assets.find(
    (item) => item.name === src.value || item.name === `assets/${src.value}`,
  )
  if (asset) src.value = `data:image/png;base64,${Buffer.from(asset.bytes).toString("base64")}`
}

function embedAssets(parent: Html.ParentNode, assets: SuppliedAsset[]): void {
  for (const node of parent.childNodes) {
    if (!("tagName" in node)) continue
    decorateElement(node, assets)
    embedAssets(node, assets)
    if ("content" in node) embedAssets((node as Html.Template).content, assets)
  }
}

type Collected = { body: string; styles: string; classes: Set<string>; style: string }

/** The page's `html` and `body` leave their classes and inline style to the section that replaces them. */
function collectRoot(node: Html.Element, out: Collected): void {
  for (const name of attrOf(node, "class")?.split(/\s+/) ?? [])
    if (name && name !== "document") out.classes.add(name)
  const style = attrOf(node, "style")
  if (style) out.style += `${style};`
}

function collectBodyAndStyles(parent: Html.ParentNode, scopeClass: string, out: Collected): void {
  for (const node of parent.childNodes) {
    if (!("tagName" in node)) continue
    if (node.tagName === "style") out.styles += pageSheet(node, scopeClass, out.classes)
    else if (node.tagName === "body") out.body = serialize(node)
    else collectBodyAndStyles(node, scopeClass, out)
  }
}

/** How a page's section turns dark in a file without scripts; plain text does with the file's switch. */
export const darkLook = ({ kind, html }: ExportPage) =>
  kind === "document" ? "switch" : darkLookOf(withoutBridge(html))

export function documentBody(page: ExportPage, assets: SuppliedAsset[], index = 0): string {
  const source = parse(page.html)
  replaceLiveComponentFrames(source)
  embedAssets(source, assets)
  const safe = parse(prepareSharedArtifact(serialize(source), { links: true }))
  const scopeClass = `export-page-${index}`
  const out: Collected = { body: "", styles: "", classes: new Set(), style: "" }
  for (const root of safe.childNodes.filter((node) => "tagName" in node)) {
    collectRoot(root, out)
    for (const node of root.childNodes)
      if ("tagName" in node && node.tagName === "body") collectRoot(node, out)
  }
  collectBodyAndStyles(safe, scopeClass, out)
  const own = [...out.classes].map((name) => ` ${escapeHtml(name)}`).join("")
  const inline = out.style ? ` style="${escapeHtml(out.style)}"` : ""
  const heading =
    page.kind === "document" && !/<h1(?:\s|>)/i.test(out.body)
      ? `<h1>${escapeHtml(page.title)}</h1>`
      : ""
  const wide = page.kind === "document" ? "" : " artifact-page"
  const oneLook = darkLook(page) ? "" : " ql-one-look"
  return `${out.styles}<section class="document${wide} ${scopeClass}${own}${oneLook}"${inline}>${heading}${readableFigures(out.body, pngSize)}</section>`
}
