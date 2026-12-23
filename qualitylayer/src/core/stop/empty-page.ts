// Whether a page would show a person nothing: the start `artifact new page-<stop>` writes, before
// anything is drawn in it. Words, a picture or a script that may draw either make it a page.

import { type DefaultTreeAdapterTypes as Html, parse } from "parse5"
import { attrOf } from "./splice.ts"

const SHOWS = new Set(["canvas", "embed", "iframe", "img", "object", "script", "svg", "video"])
const SILENT = new Set(["head", "style", "template"])

function shows(node: Html.Node): boolean {
  if (node.nodeName === "#text") return (node as Html.TextNode).value.trim() !== ""
  if (!("childNodes" in node)) return false
  if ("tagName" in node) {
    if (SHOWS.has(node.tagName)) return true
    // QualityLayer writes the proof section, so what stands there is nothing the agent drew.
    if (SILENT.has(node.tagName) || attrOf(node, "data-ql-proof") !== undefined) return false
  }
  return node.childNodes.some(shows)
}

export const drawsNothing = (html: string): boolean => !shows(parse(html))
