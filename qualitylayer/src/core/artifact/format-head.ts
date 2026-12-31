// Writing into the head of an artifact's page: its title and the lines it says about itself.

import { firstTag, type Span, spansOf, tagEnd, tagSpans, withoutSpans } from "../spans.ts"
import { attr, escapeAttr, escapeText, headOf, metaContent } from "./format-html.ts"

/** Put `tag` into the head: after `<title>…</title>`, else after `<head>`, else at the top. */
function intoHead(html: string, tag: string): string {
  const title = html.match(/<\/title\s*>/i)
  if (title?.index !== undefined) {
    const at = title.index + title[0].length
    return `${html.slice(0, at)}\n${tag}${html.slice(at)}`
  }
  return behind(html, firstTag(html, /<head\b/i), tag)
}

/** `tag` on a line of its own behind `place`, or in front of everything. */
const behind = (html: string, place: Span | null, tag: string): string =>
  place === null ? `${tag}\n${html}` : `${html.slice(0, place.to)}\n${tag}${html.slice(place.to)}`

/** The page with `<meta name="<name>" content="<value>">`, replaced or added. */
export function withMeta(html: string, name: string, value: string): string {
  const tag = `<meta name="${name}" content="${escapeAttr(value)}">`
  const head = headOf(html)
  for (const { from, to } of tagSpans(head, /<meta\b/i)) {
    if ((attr(head.slice(from, to), "name") ?? "").toLowerCase() !== name.toLowerCase()) continue
    return `${html.slice(0, from)}${tag}${html.slice(to)}`
  }
  return intoHead(html, tag)
}

/** The page's `<title …>` and where its element ends; null when it has none that is whole. */
function titleElement(head: string): { open: Span; to: number } | null {
  const from = head.search(/<title/i)
  const to = from === -1 ? -1 : tagEnd(head, from)
  const close = to === -1 ? null : /<\/title\s*>/i.exec(head.slice(to))
  return close === null ? null : { open: { from, to }, to: to + close.index + close[0].length }
}

/**
 * What the page shows: without its title, description and `ql:` lines. A change note or a rename
 * alone leaves this as it was.
 */
export function withoutDetails(html: string): string {
  const head = headOf(html)
  const gone = tagSpans(head, /<meta\b/i).filter(({ from, to }) => {
    const name = (attr(head.slice(from, to), "name") ?? "").toLowerCase()
    return name === "description" || name.startsWith("ql:")
  })
  const title = titleElement(head)
  if (title !== null) gone.push({ from: title.open.from, to: title.to })
  gone.sort((a, b) => a.from - b.from)
  // `withMeta` and `withTitle` put a line break beside the tag they add.
  const lines = gone.map(({ from, to }) => {
    if (html[from - 1] === "\n") return { from: from - 1, to }
    return { from, to: html[to] === "\n" ? to + 1 : to }
  })
  return withoutSpans(html, lines)
}

/** The page with this `<title>`, its words replaced (what else the tag says stays) or added. */
export function withTitle(html: string, title: string): string {
  const words = `${escapeText(title)}</title>`
  const found = titleElement(headOf(html))
  if (found !== null) return `${html.slice(0, found.open.to)}${words}${html.slice(found.to)}`
  const place =
    firstTag(html, /<head\b/i) ?? firstTag(html, /<html\b/i) ?? firstTag(html, /<!doctype/i)
  return behind(html, place, `<title>${words}`)
}

/** A template filled for a new artifact: its name as the title and its purpose as the description. */
export function fillArtifact(template: string, title: string, purpose: string): string {
  const filled = template
    .replaceAll("{{TITLE}}", escapeText(title))
    .replaceAll("{{PURPOSE}}", escapeAttr(purpose))
  const titled =
    spansOf(headOf(filled), /<title(?=[\s>])/i, "</title>").length > 0
      ? filled
      : withTitle(filled, title)
  return metaContent(titled, "description") === null
    ? withMeta(titled, "description", purpose)
    : titled
}
