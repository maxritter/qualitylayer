// Finding what stands between two marks in a text of any size, in one pass. A regular expression that
// looks for an end which never comes starts over at every beginning, and a small page can then hold up
// the whole App.

export type Span = { from: number; to: number }

/** Every stretch from `start` to the next `end`, in order. The first one without an end is the last look. */
export function spansOf(text: string, start: RegExp, end: string): Span[] {
  const spans: Span[] = []
  const begin = new RegExp(start.source, [...new Set([...start.flags, "g"])].join(""))
  for (let found = begin.exec(text); found !== null; found = begin.exec(text)) {
    const close = text.indexOf(end, found.index + found[0].length)
    if (close === -1) break
    const to = close + end.length
    spans.push({ from: found.index, to })
    begin.lastIndex = to
  }
  return spans
}

export function withoutSpans(text: string, spans: readonly Span[]): string {
  if (spans.length === 0) return text
  let at = 0
  const kept = spans.map(({ from, to }) => {
    const before = text.slice(at, from)
    at = to
    return before
  })
  return kept.join("") + text.slice(at)
}

/** The text of every tag that begins with `start`, up to its `>`. */
export const tagsOf = (html: string, start: RegExp): string[] =>
  spansOf(html, start, ">").map(({ from, to }) => html.slice(from, to))

/** `text` with every such tag as `make` writes it. */
export function withTags(html: string, start: RegExp, make: (tag: string) => string): string {
  let at = 0
  const out = spansOf(html, start, ">").map(({ from, to }) => {
    const before = html.slice(at, from)
    at = to
    return before + make(html.slice(from, to))
  })
  return out.join("") + html.slice(at)
}

export const withoutNotes = (text: string): string =>
  withoutSpans(text, spansOf(text, /<!--/, "-->"))

/** The first such tag, or null. */
export function firstTag(html: string, start: RegExp): Span | null {
  const from = html.search(start)
  const to = from === -1 ? -1 : html.indexOf(">", from)
  return to === -1 ? null : { from, to: to + 1 }
}
