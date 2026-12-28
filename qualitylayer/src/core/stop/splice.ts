// Changing a page's text at places parse5 found in it. Everything else stays as the agent wrote it,
// byte for byte, which a parse and a print of the whole page would not keep.

import { type DefaultTreeAdapterTypes as Html, parse } from "parse5"

export type Element = Html.Element

export type Edit = { from: number; to: number; text: string }

export const attrOf = (element: Element, name: string): string | undefined =>
  element.attrs.find((attr) => attr.name === name)?.value

export const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")

/** The page's elements in the order they stand, with their places in the text. */
export function elementsOf(html: string): Element[] {
  const found: Element[] = []
  // A list instead of a call inside a call: a page may nest deeper than calls can.
  const open: Html.ChildNode[] = [...parse(html, { sourceCodeLocationInfo: true }).childNodes]
  open.reverse()
  for (let node = open.pop(); node !== undefined; node = open.pop()) {
    if (!("tagName" in node)) continue
    found.push(node)
    for (let at = node.childNodes.length - 1; at >= 0; at--)
      open.push(node.childNodes[at] as Html.ChildNode)
  }
  return found
}

export function splice(html: string, edits: readonly Edit[]): string {
  let out = html
  for (const { from, to, text } of [...edits].sort((a, b) => b.from - a.from))
    out = out.slice(0, from) + text + out.slice(to)
  return out
}
