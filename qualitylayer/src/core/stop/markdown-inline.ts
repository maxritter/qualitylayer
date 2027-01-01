// A line of a drawn page as Markdown: its words, bold, emphasis, code and links to the web.

import { codeOf, looksLikeCode } from "./markdown-code.ts"
import { attrOf, type Element, isElement, isRead, type Node, textOf } from "./markdown-nodes.ts"

/** `plain`: the words alone, for a commit message or a one-line summary. */
export type Style = "markdown" | "plain"

/** An address on this computer: a link to it leads a reader of a pull request nowhere. */
const HERE =
  /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?![\w.-])[^\s,;)”"]*[^\s,;)”".:]/gi

/** The page's words, without characters that would be read as markup or HTML; local addresses as code. */
function escaped(text: string): string {
  const addresses = text.match(HERE) ?? []
  return text
    .split(HERE)
    .map((words, at) => `${escapedWords(words)}${addresses[at] ? `\`${addresses[at]}\`` : ""}`)
    .join("")
}

const escapedWords = (text: string): string =>
  text
    .replace(/[\\`*]/g, "\\$&")
    .replace(/<(?=[a-z/!?])/gi, "\\<")
    .replace(/\](?=\()/g, "\\]")

/** Markup hugs its words: `**a** b`, never `**a **b`. */
function wrapped(inner: string, mark: string): string {
  const words = inner.trim()
  if (words === "") return inner === "" ? "" : " "
  const lead = /^\s/.test(inner) ? " " : ""
  const end = /\s$/.test(inner) ? " " : ""
  return words.includes(mark) ? `${lead}${words}${end}` : `${lead}${mark}${words}${mark}${end}`
}

/** A link to the web keeps its address; one inside the page or the repository leads nowhere from here. */
function link(node: Element, inner: string): string {
  const href = attrOf(node, "href") ?? ""
  const words = inner.trim()
  return words !== "" && /^(?:https?|mailto):/i.test(href) && href.search(HERE) === -1
    ? `[${words}](${href.replace(/[()\s]/g, encodeURIComponent)})`
    : inner
}

const bold = (_node: Element, inner: string): string => wrapped(inner, "**")
const struck = (_node: Element, inner: string): string => wrapped(inner, "~~")

const MARKS: ReadonlyMap<string, (node: Element, inner: string) => string> = new Map([
  ["b", bold],
  ["strong", bold],
  ["em", (_node, inner) => wrapped(inner, "_")],
  ["code", codeOf],
  ["kbd", codeOf],
  ["samp", codeOf],
  ["del", struck],
  ["s", struck],
  ["strike", struck],
  ["ins", bold],
  ["mark", bold],
  ["a", link],
])

function element(node: Element, style: Style): string {
  if (!isRead(node)) return ""
  if (node.tagName === "br") return " "
  const inner = inlineOf(node.childNodes, style)
  if (style === "plain") return inner
  if (looksLikeCode(node)) return codeOf(node)
  return MARKS.get(node.tagName)?.(node, inner) ?? inner
}

/** Words a page draws apart by its styles: two elements side by side, or a label and its sentence. */
function drawnApart(before: Node, line: string, node: Node, text: string): boolean {
  if (/\s$/.test(line) || /^\s/.test(text)) return false
  if (isElement(before) && isElement(node)) return true
  if (isElement(node) && node.tagName === "small" && /\p{L}$/u.test(line)) return true
  return /[\p{Ll}\p{Nd}.!?”*]$/u.test(line) && /^\*{0,2}\p{Lu}/u.test(text)
}

/** What stands between words a page draws apart: a small print under a label follows it after a colon. */
const between = (line: string, node: Node): string =>
  isElement(node) && node.tagName === "small" && /[\p{L}\p{N}]$/u.test(line) ? ": " : " "

/** Nodes on one line; words that only the page's styles keep apart are kept apart. */
export function inlineOf(nodes: readonly Node[], style: Style): string {
  let line = ""
  let last: Node | undefined
  for (const node of nodes) {
    if (node.nodeName === "#comment") continue
    const text = isElement(node)
      ? element(node, style)
      : style === "plain"
        ? textOf(node)
        : escaped(textOf(node))
    if (text === "") continue
    line +=
      last !== undefined && drawnApart(last, line, node, text)
        ? `${between(line, node)}${text}`
        : text
    last = node
  }
  return line
}

/** An element's words on one line. */
export const lineOf = (nodes: readonly Node[], style: Style): string =>
  inlineOf(nodes, style).replace(/\s+/g, " ").trim()
