// The section and state of a static design that an export asks for, with nothing beside it.

import { type DefaultTreeAdapterTypes as Html, parse, serialize } from "parse5"
import { defaultState, stateName } from "../core/artifact/states.ts"
import type { ExportPage } from "../core/export/types.ts"

export function hasContent(node: Html.Node): boolean {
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
export function staticSelection(html: string, page: ExportPage) {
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
