import { marked, type Token } from "marked"
import { parseDoc } from "./frontmatter.ts"

export function headingSlug(text: string): string {
  const words =
    text
      .toLowerCase()
      .replace(/[`*_]/g, "")
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  return words
    .join("-")
    .slice(0, 80)
    .replace(/[\uD800-\uDBFF]$/, "")
}

export function headingSlugger() {
  const seen = new Map<string, number>()
  return (title: string) => {
    const base = headingSlug(title) || "section"
    const count = (seen.get(base) ?? 0) + 1
    seen.set(base, count)
    return count === 1 ? base : `${base}~${count}`
  }
}

/** Section headings keep the same anchors on the step page, which omits the other levels. */
export function headingAnchors(tokens: readonly Token[]) {
  const next = headingSlugger()
  const anchors = new Map<Token, string>()
  for (const section of [true, false]) {
    for (const token of tokens) {
      if (token.type === "heading" && (token.depth === 2) === section)
        anchors.set(token, next(token.text))
    }
  }
  return anchors
}

export function documentHeadings(markdown: string) {
  const tokens = marked.lexer(parseDoc(markdown).body)
  const anchors = headingAnchors(tokens)
  return tokens.flatMap((token) =>
    token.type === "heading" ? [{ text: token.text, slug: anchors.get(token) }] : [],
  )
}
