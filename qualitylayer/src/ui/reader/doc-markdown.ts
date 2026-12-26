import DOMPurify from "dompurify"
import { marked, type Token } from "marked"
import { escapeHtml } from "./copy-out.ts"

export const SAFE_URL = /^(https?:|mailto:|data:image\/(png|jpeg|gif|webp);)/i

export function stripFrontmatter(markdown: string): string {
  if (!markdown.startsWith("---")) return markdown
  const end = markdown.indexOf("\n---", 3)
  return end === -1 ? markdown : markdown.slice(markdown.indexOf("\n", end + 1) + 1)
}

export const quoteOf = (raw: string) => raw.replace(/\s+/g, " ").trim().slice(0, 200)

/**
 * The first layer, independent of any DOM: a plan is markdown, so raw HTML in it
 * is shown as text, and a link that does not go to the web or a mail address becomes its words.
 * Rich HTML belongs in an artifact, which is sandboxed.
 */
export function neutralise(tokens: Token[]): void {
  void marked.walkTokens(tokens, (token) => {
    if (token.type === "html")
      token.text = /^<!--[\s\S]*?-->[ \t\r\n]*$/.test(token.raw) ? "" : escapeHtml(token.raw)
    if ((token.type === "link" || token.type === "image") && !SAFE_URL.test(token.href.trim())) {
      // Keep the words, drop the target. Not even "#": the URL hash belongs to the router.
      token.type = "text"
    }
  })
}

const URL_ATTRS = ["href", "src", "xlink:href", "action", "formaction"] as const

function scrubNodeAttributes(node: Element): void {
  for (const name of URL_ATTRS) {
    const value = node.getAttribute?.(name)
    if (value != null && !SAFE_URL.test(value.trim())) node.removeAttribute(name)
  }
  // A code block that scrolls sideways takes the keyboard's focus, so it can be read without a mouse.
  if (node.tagName === "PRE") node.setAttribute("tabindex", "0")
  // A task list's box says done or not done: a disabled control with no name is no use to a reader that speaks it.
  if (node.tagName === "INPUT" && node.getAttribute("type") === "checkbox")
    node.setAttribute("aria-label", node.hasAttribute("checked") ? "Done" : "Not done")
  if (node.tagName === "A" && node.hasAttribute("href")) {
    node.setAttribute("rel", "noopener noreferrer")
    node.setAttribute("target", "_blank")
  }
}

// Bound to the window on first use, not at import: a sanitiser created without a
// DOM silently returns its input unchanged.
let purifier: { window: Window; purify: ReturnType<typeof DOMPurify> } | null = null

const FORBIDDEN = ["style", "onerror", "onclick"]

function clean(html: string, forbidden: string[]): string {
  if (purifier === null || purifier.window !== window) {
    const purify = DOMPurify(window)
    purify.addHook("afterSanitizeAttributes", scrubNodeAttributes)
    purifier = { window, purify }
  }
  if (!purifier.purify.isSupported) throw new Error("no DOM to sanitise the document with")
  return purifier.purify.sanitize(html, {
    FORBID_TAGS: ["style", "iframe", "form", "object", "embed"],
    FORBID_ATTR: forbidden,
  })
}

export const sanitize = (html: string): string => clean(html, FORBIDDEN)

/** For a preview nobody leaves: a link keeps its look and has nowhere to go. */
export const sanitizeWithoutTargets = (html: string): string =>
  clean(html, [...FORBIDDEN, "href", "xlink:href"])

/** A ```diff fence as a review tool shows it: added, removed and hunk lines marked one by one. */
export function diffHtml(source: string): string {
  const lines = source.replace(/\n$/, "").split("\n")
  const rows = lines.map((line) => {
    const kind = line.startsWith("@@")
      ? "hunk"
      : line.startsWith("+")
        ? "add"
        : line.startsWith("-")
          ? "del"
          : "ctx"
    return `<span class="d-${kind}">${line === "" ? " " : escapeHtml(line)}</span>`
  })
  return `<pre class="diff"><code>${rows.join("")}</code></pre>`
}

/** Separator breaks add no characters to a path’s copied or quoted text. */
export function markdownRenderer() {
  const renderer = new marked.Renderer()
  const codespan = renderer.codespan.bind(renderer)
  renderer.codespan = (token) =>
    token.text.includes("/") && !/\s/.test(token.text)
      ? `<code>${escapeHtml(token.text).replace(/([/-])/g, "$1<wbr>")}</code>`
      : codespan(token)
  return renderer
}

/** Tokens as sanitised HTML, block by block or inline. */
export const htmlOf = (tokens: Token[]) => {
  const list = [...tokens] as Token[] & { links: Record<string, never> }
  list.links = {}
  return sanitize(marked.parser(list, { renderer: markdownRenderer() }))
}

export const inlineOf = (tokens: Token[]) =>
  sanitize(marked.Parser.parseInline(tokens, { renderer: markdownRenderer() }))

/** A line of a paragraph that opens with a bold label (`**Size:** …`), after the paragraph's first. */
const LABEL_LINE = /\n(?=\*\*[^*\n]+:\*\*)/g

/**
 * Labelled lines written one under another (`**Size:** …` then `**Risky:** …`) are separate facts:
 * each keeps its own line, where Markdown would run them together into one.
 */
export function labelledLines(tokens: Token[]): void {
  for (const token of tokens) {
    if (token.type !== "paragraph" || !/\n\*\*[^*\n]+:\*\*/.test(token.text)) continue
    token.tokens = marked.Lexer.lexInline(token.text.replace(LABEL_LINE, "  \n"))
  }
}

export function extractNamedLens(token: Token, current: string | undefined): string | undefined {
  if (token.type === "heading") return undefined
  if (token.type !== "paragraph") return current
  const namedLens = /^\*\*(?:Lens|Kind):\*\*\s*([a-z-]+)\s*$/i.exec(token.text.trim())?.[1]
  return namedLens !== undefined ? namedLens.toLowerCase() : current
}
