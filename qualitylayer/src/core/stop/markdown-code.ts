// What a drawn page writes as code, as Markdown: by its tag or by a class of the page's own, with what it marks as
// taken out or put in.

import {
  attrOf,
  type Element,
  isBlock,
  isElement,
  isShown,
  type Node,
  textOf,
  within,
} from "./markdown-nodes.ts"

function codeText(text: string): string {
  const words = text.replace(/\s+/g, " ").trim()
  if (words === "") return ""
  const longest = Math.max(0, ...(words.match(/`+/g) ?? []).map((run) => run.length))
  const fence = "`".repeat(longest + 1)
  return longest === 0 ? `\`${words}\`` : `${fence} ${words} ${fence}`
}

function raw(node: Node): string {
  if (!isElement(node)) return textOf(node)
  if (node.tagName === "br") return "\n"
  // In code a short `<i>` is a coloured sign of it, never a pin.
  return isShown(node) ? rawText(node) : ""
}

/** The words of an element as they stand, line breaks included: what a `<pre>` holds. */
export const rawText = (element: Element): string => element.childNodes.map(raw).join("")

/** What a page marks as taken out or put in, with the sign it has in Markdown. */
const CHANGED: ReadonlyMap<string, string> = new Map([
  ["del", "~~"],
  ["s", "~~"],
  ["strike", "~~"],
  ["ins", "**"],
  ["mark", "**"],
])

/** Code, in parts where some of it is marked as taken out or put in: no sign works inside one. */
export function codeOf(node: Element): string {
  const signOf = (each: Node) => (isElement(each) ? CHANGED.get(each.tagName) : undefined)
  if (!node.childNodes.some(signOf)) return codeText(rawText(node))
  const parts: { sign: string; text: string }[] = []
  for (const each of node.childNodes) {
    const sign = signOf(each) ?? ""
    const last = parts.at(-1)
    if (last?.sign === sign) last.text += raw(each)
    else parts.push({ sign, text: raw(each) })
  }
  return parts
    .map(({ sign, text }) => {
      const code = codeText(text)
      const apart = code === "" ? "" : `${sign}${code}${sign}`
      return `${/^\s/.test(text) ? " " : ""}${apart}${/\s$/.test(text) ? " " : ""}`
    })
    .join("")
    .trim()
}

/** A page's own class for what is written as code. */
export const looksLikeCode = (node: Element): boolean =>
  /(?:^|\s)(?:code|cmd|mono)(?:\s|$)/.test(attrOf(node, "class") ?? "") &&
  !within(node).some((each) => each !== node && isBlock(each))
