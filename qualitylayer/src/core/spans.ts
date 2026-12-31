// Finding what stands between two marks in a text of any size, in one pass. A regular expression that
// looks for an end which never comes starts over at every beginning, and a small page can then hold up
// the whole App.

export type Span = { from: number; to: number }

/** Every stretch from `start` to the next `end`, in order. The first one without an end is the last look. */
export const spansOf = (text: string, start: RegExp, end: string): Span[] =>
  stretches(text, start, (from, found) => {
    const close = text.indexOf(end, from + found.length)
    return close === -1 ? -1 : close + end.length
  })

function stretches(
  text: string,
  start: RegExp,
  endOf: (from: number, found: string) => number,
): Span[] {
  const spans: Span[] = []
  const begin = new RegExp(start.source, [...new Set([...start.flags, "g"])].join(""))
  for (let found = begin.exec(text); found !== null; found = begin.exec(text)) {
    const to = endOf(found.index, found[0])
    if (to === -1) break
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

/**
 * Where the tag that begins at `from` ends, or -1. As in a browser, a `>` inside a quoted value is
 * part of the value; a quote that never closes counts as none.
 */
export function tagEnd(html: string, from: number): number {
  const mark = /=\s*["']|>/g
  mark.lastIndex = from
  for (let found = mark.exec(html); found !== null; found = mark.exec(html)) {
    if (found[0] === ">") return mark.lastIndex
    const close = html.indexOf(found[0].slice(-1), mark.lastIndex)
    if (close !== -1) mark.lastIndex = close + 1
  }
  return -1
}

/** Every tag that begins with `start`, up to its `>`. */
export const tagSpans = (html: string, start: RegExp): Span[] =>
  stretches(html, start, (from) => tagEnd(html, from))

export const tagsOf = (html: string, start: RegExp): string[] =>
  tagSpans(html, start).map(({ from, to }) => html.slice(from, to))

/** `text` with every such tag as `make` writes it. */
export function withTags(html: string, start: RegExp, make: (tag: string) => string): string {
  let at = 0
  const out = tagSpans(html, start).map(({ from, to }) => {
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
  const to = from === -1 ? -1 : tagEnd(html, from)
  return to === -1 ? null : { from, to }
}
