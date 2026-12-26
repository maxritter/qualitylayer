// An exported file without any script follows the reader's own light or dark, and its switch turns that
// over. CSS cannot ask "the system or the switch" in one selector, so a rule of one theme is written for
// each of the two systems: a checked switch means dark on a light system and light on a dark one.

import { type CssNode, clone, generate, type List, parse, type Rule, walk } from "css-tree"
import { DARK_NOW, LIGHT_NOW } from "./theme-toggle.ts"

const SWITCH = "#ql-export-theme"
const PLACE = "html:has(#ql-export-other)"
const turned = (css: string) =>
  css.replaceAll(LIGHT_NOW, PLACE).replaceAll(DARK_NOW, LIGHT_NOW).replaceAll(PLACE, DARK_NOW)

const forBothSystems = (rule: string): string =>
  `@media not all and (prefers-color-scheme:dark){${rule}}@media (prefers-color-scheme:dark){${turned(rule)}}`

const nodesOf = (css: string): List<CssNode> => {
  const sheet = parse(css)
  if (sheet.type !== "StyleSheet") throw new Error("not a stylesheet")
  return sheet.children
}

const ASKS = /^(?:screen and ?)?\(prefers-color-scheme:(dark|light)\)$/

/** A rule from `@media (prefers-color-scheme: …)`, said as a rule of that theme with the weight it had. */
function asThemed(rule: Rule, theme: "dark" | "light"): string {
  const own = clone(rule) as Rule
  if (own.prelude.type !== "SelectorList") return generate(own)
  const now = theme === "dark" ? DARK_NOW : LIGHT_NOW
  const selectors = own.prelude.children
    .toArray()
    .map((selector) => generate(selector))
    .map((text) => (text.includes(SWITCH) ? text : `:where(${now}) ${text}`))
  return `${selectors.join(",")}${generate(own.block)}`
}

/** The stylesheet of a page whose selectors are scoped already (scope-css.ts), for both systems. */
export function followSystem(css: string): string {
  const tree = parse(css)
  walk(tree, {
    visit: "Atrule",
    enter(node, item, list) {
      const asked = node.prelude && node.name === "media" ? ASKS.exec(generate(node.prelude)) : null
      const rules = node.block?.children.toArray() ?? []
      if (!asked || !item || !list || !rules.every((rule) => rule.type === "Rule")) return
      const theme = asked[1] === "dark" ? "dark" : "light"
      list.insertList(nodesOf(rules.map((rule) => asThemed(rule as Rule, theme)).join("")), item)
      list.remove(item)
    },
  })
  walk(tree, {
    visit: "Rule",
    enter(node, item, list) {
      if (this.rule || !item || !list) return
      const text = generate(node)
      if (!text.includes(SWITCH)) return
      list.insertList(nodesOf(forBothSystems(text)), item)
      list.remove(item)
    },
  })
  return generate(tree)
}
