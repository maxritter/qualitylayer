// A plan's or a review's document as it may leave: its own text without the front matter, the
// request as typed, the answers and reviews, and the marks that name files here.

import { extractFences } from "../docs/fence-scanner.ts"
import { parseDoc } from "../docs/frontmatter.ts"
import { parseMarkers } from "../docs/markers.ts"
import { sectionRanges } from "../docs/rules/types.ts"
import type { Cleaner } from "./clean.ts"

/** Sections that are the sender's own records or words, not what is proposed. */
const PRIVATE_SECTIONS = new Set([
  "your request",
  "decided with you",
  "reviews",
  "code",
  "ship",
  "ship steps",
  "commands",
  "second opinion",
])
/** Marked parts whose text comes from the plan itself; every other marked part is a record. */
const PLAN_PARTS = new Set([
  "summary",
  "decide",
  "decisions",
  "slices",
  "limits",
  "risk",
  "acceptance",
])

/** `designs` gives the shared file of a design the text shows; one that does not travel is left out. */
function withoutMarkers(body: string, designs: ReadonlyMap<string, string>): string {
  const lines: (string | null)[] = body.split(/\r?\n/)
  const shown = (name: string) => {
    const file = designs.get(name)
    return file === undefined ? "" : `Design: ${file}`
  }
  for (const { name, args, line, endLine } of parseMarkers(body).markers) {
    if (name === "artifact") {
      lines.fill(null, line - 1, endLine)
      lines[line - 1] = shown(args[0] ?? "")
    } else if (!PLAN_PARTS.has(name)) lines.fill(null, line - 1, endLine)
  }
  for (const fence of extractFences(body)) {
    if (fence.kind !== "artifact") continue
    lines.fill(null, fence.line - 1, fence.endLine)
    lines[fence.line - 1] = shown(fence.body.trim())
  }
  return lines.filter((line) => line !== null).join("\n")
}

function withoutPrivateSections(body: string): string {
  const dropped = sectionRanges(body).filter(({ heading }) =>
    PRIVATE_SECTIONS.has(heading.toLowerCase()),
  )
  return body
    .split(/\r?\n/)
    .filter((_, at) => !dropped.some(({ start, end }) => at + 1 >= start && at + 1 < end))
    .join("\n")
}

/** `[dial]: evidence/dial.png`, the place a picture or a link names further up. */
const LOCAL_PLACE = /^ {0,3}\[([^\]\n]+)\]:[ \t]*(?:\n[ \t]*)?<?(?!https?:|data:|mailto:|#)\S.*$/gim
const PICTURE = /!\[((?:[^[\]]|\[[^\]]*\])*)\](?:\((?:[^()]|\([^()]*\))*\)|\[([^\]]*)\])?/g
const ONLINE = /^!\[[\s\S]*\]\(\s*<?(?:https?|data):/i
const labelOf = (text: string): string => text.trim().replace(/\s+/g, " ").toLowerCase()

/** Pictures stand in files here, and comments are notes to an agent. */
function withoutLocalMarks(body: string): string {
  const gone = new Set<string>()
  const text = body.replace(/<!--[\s\S]*?-->/g, "").replace(LOCAL_PLACE, (_, label: string) => {
    gone.add(labelOf(label))
    return ""
  })
  return text
    .replace(PICTURE, (picture, words: string, label?: string) => {
      const inline = /\]\((?:[^()]|\([^()]*\))*\)$/.test(picture)
      if (inline) return ONLINE.test(picture) ? picture : words
      return gone.has(labelOf(label || words)) ? words : picture
    })
    .replace(/<img\b[^>]*>/gi, (tag) => (/\bsrc\s*=\s*["']?(?:https?|data):/i.test(tag) ? tag : ""))
}

export function sharedDocument(
  markdown: string,
  clean: Cleaner,
  designs: ReadonlyMap<string, string> = new Map(),
): string {
  const body = parseDoc(markdown).body
  const text = withoutLocalMarks(withoutPrivateSections(withoutMarkers(body, designs)))
  return `${clean(text)
    .replace(/\n{3,}/g, "\n\n")
    .trim()}\n`
}
