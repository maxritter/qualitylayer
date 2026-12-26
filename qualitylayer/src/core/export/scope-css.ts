import {
  type CssNode,
  clone,
  generate,
  ident,
  parse as parseCss,
  type SelectorList,
  walk,
} from "css-tree"
import { extractLeadingTheme, isRootType, themePrefixNodes } from "./root-selector.ts"

const UNSCOPED_ATRULES = new Set(["keyframes", "-webkit-keyframes", "font-face", "page"])

/** `html body .x` and `html.wide body .x` name the root twice; the page's section stands in for both. */
function withoutSecondRoot(rest: CssNode[]): CssNode[] {
  const at = rest.findIndex((node) => node.type === "Combinator")
  return at >= 0 && isRootType(rest[at + 1]) ? [...rest.slice(0, at), ...rest.slice(at + 2)] : rest
}

/** Whether a selector starts at a class the page's own root carries (`.app .card`, `<body class="app">`). */
function startsAtRoot(nodes: CssNode[], rootClasses: ReadonlySet<string>): boolean {
  const end = nodes.findIndex((node) => node.type === "Combinator")
  return (end < 0 ? nodes : nodes.slice(0, end)).some(
    (node) => node.type === "ClassSelector" && rootClasses.has(ident.decode(node.name)),
  )
}

function scopeSelector(selector: CssNode, scopeClass: string): void {
  if (selector.type !== "Selector") return
  const nodes = selector.children.toArray()
  if (nodes.length === 0) return
  const themed = extractLeadingTheme(nodes)
  if (themed !== null) {
    const afterTheme = withoutSecondRoot(themed.rest)
    selector.children.fromArray([
      ...themePrefixNodes(themed.theme),
      { type: "Combinator", name: " " },
      { type: "ClassSelector", name: scopeClass },
      ...afterTheme,
    ])
    return
  }
  if (isRootType(nodes[0])) {
    const afterRoot = withoutSecondRoot(nodes.slice(1))
    selector.children.fromArray([{ type: "ClassSelector", name: scopeClass }, ...afterRoot])
    return
  }
  selector.children.prepend(selector.children.createItem({ type: "Combinator", name: " " }))
  selector.children.prependData({ type: "ClassSelector", name: scopeClass })
}

/** A selector that starts at a root class, for the page's section itself; null when it cannot be it. */
function atScopedRoot(selector: CssNode, scopeClass: string): CssNode | null {
  if (selector.type !== "Selector") return null
  const [first, ...rest] = selector.children.toArray()
  // `div.app` is never the page's root, `*.app` is.
  if (!first || (first.type === "TypeSelector" && first.name !== "*")) return null
  const nodes = first.type === "TypeSelector" ? rest : [first, ...rest]
  selector.children.fromArray([{ type: "ClassSelector", name: scopeClass }, ...nodes])
  return selector
}

function scopeSelectorList(
  { children }: SelectorList,
  scopeClass: string,
  rootClasses: ReadonlySet<string>,
): void {
  const atRoot = children
    .toArray()
    .filter((s) => s.type === "Selector" && startsAtRoot(s.children.toArray(), rootClasses))
    .map((s) => clone(s))
  for (const selector of children) scopeSelector(selector, scopeClass)
  for (const selector of atRoot) {
    const scoped = atScopedRoot(selector, scopeClass)
    if (scoped) children.appendData(scoped)
  }
}

/** Scope every stylesheet rule to `scopeClass` so multi-page exports cannot leak styles across pages.
 * `rootClasses` are the classes of the page's `html` and `body`, which the scoped section carries. */
export function scopeArtifactCss(
  css: string,
  scopeClass: string,
  rootClasses: ReadonlySet<string> = new Set(),
): string {
  try {
    const tree = parseCss(css)
    walk(tree, {
      visit: "Rule",
      enter(node) {
        if (this.atrule && UNSCOPED_ATRULES.has(ident.decode(this.atrule.name).toLowerCase()))
          return
        // A nested rule follows its outer one, which is scoped.
        if (this.rule || node.prelude.type !== "SelectorList") return
        scopeSelectorList(node.prelude, scopeClass, rootClasses)
      },
    })
    return generate(tree)
  } catch {
    return ""
  }
}
