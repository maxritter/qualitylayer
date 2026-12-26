// Live component frames never leave with an export: each becomes its static text, or an inert frame.
import { type DefaultTreeAdapterTypes as Html, parse } from "parse5"
import type { ComponentSectionView } from "../factory-contracts.ts"
import { escapeHtml } from "./export-files-validate.ts"

/**
 * Render a component section to inert static Tier 1 HTML for print, PDF, and Share exports.
 * Hard invariant (v16 §3.2): live Tier 2 `view.html` iframes are NEVER serialized into exports.
 */
export function renderStaticComponentFallbackHtml(section: ComponentSectionView): string {
  const heading = escapeHtml(section.title || section.component)
  const markdownLines = (section.fallbackMarkdown || "").split(/\r?\n/)
  const bodyHtml = markdownLines
    .map((line) => {
      const trimmed = line.trim()
      if (!trimmed) return ""
      if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
        return `<p class="ql-component-fallback-item">• ${escapeHtml(trimmed.slice(2))}</p>`
      }
      return `<p>${escapeHtml(trimmed)}</p>`
    })
    .filter(Boolean)
    .join("")
  return `<section class="ql-component-static-fallback" data-component="${escapeHtml(section.component)}"><h3>${heading}</h3>${bodyHtml || "<p>(No structured output)</p>"}</section>`
}

export const attrOf = (node: Html.Element, name: string) =>
  node.attrs.find((a) => a.name === name)?.value

/** The static fallback's nodes for a live component frame that carries its Markdown. */
function staticReplacementFor(node: Html.Element, fallbackMarkdown: string): Html.ChildNode[] {
  const refAttr = attrOf(node, "data-ql-component")
  const replacement = parse(
    renderStaticComponentFallbackHtml({
      component: (refAttr ?? "local/component") as ComponentSectionView["component"],
      componentDigest: "",
      title: attrOf(node, "data-ql-component-title") ?? refAttr ?? "Component",
      render: { tier: 1, tree: [] },
      data: null,
      fallbackMarkdown,
      readOnly: true,
    }),
  )
  const bodyNode = replacement.childNodes
    .filter((n): n is Html.Element => "tagName" in n)
    .flatMap((n) => n.childNodes)
    .find((n): n is Html.Element => "tagName" in n && n.tagName === "body")
  return bodyNode ? bodyNode.childNodes : []
}

/** Any remaining iframe in export MUST be inert with `sandbox=""` and stripped `src`/`srcdoc` scripts. */
function makeInert(node: Html.Element): void {
  node.attrs = [
    ...node.attrs.filter((a) => a.name !== "sandbox" && a.name !== "srcdoc" && a.name !== "src"),
    { name: "sandbox", value: "" },
  ]
}

/** The nodes that stand in for an element: its static fallback, or the element made safe. */
function exportedNodes(node: Html.Element): Html.ChildNode[] {
  const isIframe = node.tagName === "iframe"
  const isTier2Wrapper = node.attrs.some(
    (a) => a.name === "data-ql-component-frame" || a.name === "data-ql-tier2",
  )
  if (isIframe || isTier2Wrapper) {
    const fallbackAttr = attrOf(node, "data-ql-fallback-markdown")
    if (fallbackAttr !== undefined) return staticReplacementFor(node, fallbackAttr)
    if (isIframe) makeInert(node)
  }
  replaceLiveComponentFrames(node)
  if ("content" in node) replaceLiveComponentFrames((node as Html.Template).content)
  return [node]
}

export function replaceLiveComponentFrames(parent: Html.ParentNode): void {
  parent.childNodes = parent.childNodes.flatMap((node) =>
    "tagName" in node ? exportedNodes(node) : [node],
  )
}
