// A task document cut at its second-level headings. Pure and free of the server, so the demo uses it too.

import { headingSlug, headingSlugger } from "./anchor.ts"
import { parseDoc } from "./frontmatter.ts"

export type DocSection = {
  /** The second-level heading's words. */
  title: string
  anchor?: string
  /** The section as written, its heading line first, up to the next second-level heading. */
  markdown: string
}

export type DocSections = {
  /** The document's name in the task folder: `01-plan.md`. */
  name: string
  /** The role the file plays in its task; null for a file no role names. */
  role: string | null
  /** What comes before the first section: the title and any lead-in. */
  preamble: string
  sections: DocSection[]
}

function headingTitle(line: string): string | null {
  const prefix = /^## +/.exec(line)
  if (prefix === null) return null
  let start = prefix[0].length
  // The former heading capture needed one character, even for an empty trimmed title.
  if (start === line.length || /[\r\n\u2028\u2029]/.test(line[start] ?? "")) {
    if (start <= 3) return null
    start--
  }
  const trimmed = Math.max(start + 1, line.trimEnd().length)
  let end = trimmed
  while (end > start + 1 && line[end - 1] === "#") end--
  if (!/\s/.test(line[end - 1] ?? "")) end = trimmed
  const title = line.slice(start, end).trimEnd()
  return /[\r\n\u2028\u2029]/.test(title) ? null : title.trim()
}

/** Cut `markdown` (frontmatter left out); a heading inside a fenced block is not one. */
export function splitSections(markdown: string): {
  preamble: string
  sections: DocSection[]
} {
  const body = parseDoc(markdown).body
  const lines = body.split("\n")
  const starts: { at: number; title: string }[] = []
  let fence: string | null = null
  lines.forEach((line, at) => {
    const opened = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (opened !== undefined) {
      if (fence === null) fence = opened.slice(0, 3)
      else if (opened.startsWith(fence)) fence = null
      return
    }
    if (fence !== null) return
    const title = headingTitle(line)
    if (title !== null) starts.push({ at, title })
  })
  const piece = (from: number, to: number) => lines.slice(from, to).join("\n")
  const first = starts[0]?.at ?? lines.length
  const next = headingSlugger()
  const sections = starts.map((start, index) => {
    const end = starts[index + 1]?.at ?? lines.length
    const anchor = next(start.title)
    return {
      title: start.title,
      ...(anchor === headingSlug(start.title) ? {} : { anchor }),
      // Every piece but the last keeps the newline that joined it to the next, so the cut puts back together.
      markdown: piece(start.at, end) + (end < lines.length ? "\n" : ""),
    }
  })
  return { preamble: piece(0, first) + (first < lines.length ? "\n" : ""), sections }
}
