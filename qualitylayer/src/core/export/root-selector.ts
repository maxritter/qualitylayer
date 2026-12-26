// How a page's stylesheet names its root and its theme, and what an export puts there instead.

import { type CssNode, parse as parseCss, type Selector } from "css-tree"

type Theme = "dark" | "light"

export function isRootType(node: CssNode | undefined): boolean {
  if (!node) return false
  if (node.type === "TypeSelector") return node.name === "html" || node.name === "body"
  return node.type === "PseudoClassSelector" && node.name === "root"
}

function themeAttrValue(node: CssNode | undefined): Theme | null {
  if (node?.type !== "AttributeSelector") return null
  if (node.name.name.toLowerCase() !== "data-theme" || node.matcher !== "=" || !node.value)
    return null
  const lower = (node.value.type === "String" ? node.value.value : node.value.name).toLowerCase()
  return lower === "dark" || lower === "light" ? lower : null
}

/** What a selector list starts with; any other node as it is. */
function firstOfList(node: CssNode | undefined): CssNode | undefined {
  if (node?.type !== "SelectorList") return node
  const first = node.children.first
  return first?.type === "Selector" ? (first.children.first ?? undefined) : undefined
}

function negatedThemeValue(node: CssNode | undefined): Theme | null {
  if (node?.type !== "PseudoClassSelector" || node.name.toLowerCase() !== "not") return null
  const children = node.children?.toArray() ?? []
  if (children.length !== 1) return null
  const val = themeAttrValue(firstOfList(children[0]))
  if (val === "light") return "dark"
  if (val === "dark") return "light"
  return null
}

export function extractLeadingTheme(nodes: CssNode[]): { theme: Theme; rest: CssNode[] } | null {
  const firstTheme = themeAttrValue(nodes[0]) ?? negatedThemeValue(nodes[0])
  if (firstTheme !== null) return { theme: firstTheme, rest: nodes.slice(1) }
  if (isRootType(nodes[0])) {
    const secondTheme = themeAttrValue(nodes[1]) ?? negatedThemeValue(nodes[1])
    if (secondTheme !== null) return { theme: secondTheme, rest: nodes.slice(2) }
  }
  return null
}

export function themePrefixNodes(theme: Theme): CssNode[] {
  const expr =
    theme === "dark"
      ? "html:has(#ql-export-theme:checked)"
      : "html:not(:has(#ql-export-theme:checked))"
  const parsed = parseCss(expr, { context: "selector" }) as Selector
  return parsed.children.toArray()
}
