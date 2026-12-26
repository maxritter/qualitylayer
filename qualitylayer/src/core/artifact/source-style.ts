// One inline style of one element, changed in the page's source: alignment and the space above, nothing
// else. The rest of the attribute and of the file stays as the agent wrote it.

export type SourceRange = { startOffset: number; endOffset: number }
/** An element's start tag in the source, with its style attribute where it has one. */
export type StyledTag = SourceRange & { attrs?: Record<string, SourceRange>; style?: string }

/** The space above is a margin, or padding where a margin moves nothing (a text that begins its section). */
export const PAGE_STYLES = ["text-align", "margin-top", "padding-top"] as const
export type PageStyle = (typeof PAGE_STYLES)[number]

const ALIGNMENTS = new Set(["left", "center", "right"])
const SPACE = /^(?:0|[1-9]\d?|1\d{2}|200)px$/

export const isPageStyle = (property: unknown, value: unknown): boolean => {
  if (typeof value !== "string") return false
  if (property === "text-align") return ALIGNMENTS.has(value)
  return (property === "margin-top" || property === "padding-top") && SPACE.test(value)
}

const escapeAttribute = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")

const CLOSING: Record<string, string> = { '"': '"', "'": "'", "(": ")" }

/** The declarations of a style attribute; a `;` inside quotes or brackets (a data: URL) ends none. */
export function declarationsOf(style: string): string[] {
  const found: string[] = []
  // An opening character that is never closed is one like any other, and so is every later one of its kind.
  const unclosed = new Set<string>()
  let from = 0
  let at = 0
  while (at < style.length) {
    const closing = CLOSING[style.charAt(at)]
    const quoted = closing !== undefined && !unclosed.has(closing)
    const end = quoted ? style.indexOf(closing, at + 1) : -1
    if (quoted && end === -1) unclosed.add(closing)
    if (style[at] === ";") {
      found.push(style.slice(from, at))
      from = at + 1
    }
    at = Math.max(at, end) + 1
  }
  return [...found, style.slice(from)].map((rule) => rule.trim()).filter(Boolean)
}

const nameOf = (declaration: string) => declaration.split(":")[0]?.trim().toLowerCase()

/** What a style attribute says for one property; undefined when it says nothing. */
export function styleValue(style: string | undefined, property: PageStyle): string | undefined {
  const rule = declarationsOf(style ?? "").findLast((each) => nameOf(each) === property)
  return rule?.slice(rule.indexOf(":") + 1).trim()
}

/** Where another attribute goes: before `>`, or before `/>` unless that slash ends an unquoted value. */
function tagEnd(html: string, { startOffset, endOffset, attrs = {} }: StyledTag): number {
  const slash = endOffset - 2
  const closes = html.slice(startOffset, endOffset).endsWith("/>")
  return closes && Object.values(attrs).every((each) => each.endOffset <= slash)
    ? slash
    : endOffset - 1
}

export function withStyle(html: string, tag: StyledTag, property: PageStyle, value: string) {
  const kept = declarationsOf(tag.style ?? "").filter((rule) => nameOf(rule) !== property)
  const attribute = `style="${escapeAttribute([...kept, `${property}:${value}`].join(";"))}"`
  const old = tag.attrs?.style
  if (old) return html.slice(0, old.startOffset) + attribute + html.slice(old.endOffset)
  const end = tagEnd(html, tag)
  return `${html.slice(0, end).trimEnd()} ${attribute}${html.slice(end)}`
}
