// The tags of a page that name other files, found in one pass. A regular expression that looks for an
// end which never comes starts over at every tag, and a page of a few hundred kilobytes can then hold
// up whoever packs it.

/** A comment, a script or style with what is in it, or a tag that stands alone. */
export type PageTag = {
  index: number
  whole: string
  /** In small letters; empty for a comment. */
  name: string
  attrs: string
  inner: string
}

const OPENING = /<!--|<(script|style|link|img|source|video|audio|track|input)\b/gi
const CLOSING: Record<string, () => RegExp> = {
  script: () => /<\/script\s*>/gi,
  style: () => /<\/style\s*>/gi,
}

/** Finds where a tag ends: at the first `>` outside its quotes. */
class TagEnds {
  /** A quote was open to the end of the page once: from then on they count for nothing. */
  private loose = false
  constructor(private readonly html: string) {}

  after(from: number): number {
    const quoted = this.loose ? -1 : this.quoted(from)
    if (quoted !== -1) return quoted
    this.loose = true
    return this.html.indexOf(">", from)
  }

  private quoted(from: number): number {
    const mark = /[>"']/g
    mark.lastIndex = from
    for (let found = mark.exec(this.html); found; found = mark.exec(this.html)) {
      if (found[0] === ">") return found.index
      const close = this.html.indexOf(found[0], found.index + 1)
      if (close === -1) return -1
      mark.lastIndex = close + 1
    }
    return -1
  }
}

/** Every such tag, in order. What a browser would read to the end of the page ends the search too. */
export function* tagsNamingFiles(html: string): Generator<PageTag> {
  const ends = new TagEnds(html)
  const opening = new RegExp(OPENING)
  for (let found = opening.exec(html); found; found = opening.exec(html)) {
    const { index } = found
    const name = (found[1] ?? "").toLowerCase()
    const start = index + found[0].length
    const close = name === "" ? html.indexOf("-->", start) : ends.after(start)
    if (close === -1) return
    let [end, inner] = [close + (name === "" ? 3 : 1), ""]
    const closing = CLOSING[name]?.()
    if (closing) {
      closing.lastIndex = end
      const last = closing.exec(html)
      if (last === null) return
      inner = html.slice(end, last.index)
      end = last.index + last[0].length
    }
    const attrs = name === "" ? "" : html.slice(start, close)
    yield { index, whole: html.slice(index, end), name, attrs, inner }
    opening.lastIndex = end
  }
}
