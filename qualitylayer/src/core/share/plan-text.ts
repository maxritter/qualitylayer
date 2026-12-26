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

/** Pictures stand in files here, and comments are notes to an agent. */
function withoutLocalMarks(body: string): string {
  const comments = body.replace(/<!--[\s\S]*?-->/g, "")
  return comments.replace(/!\[([^\]]*)\]\((?!https?:|data:)[^)]*\)/g, "$1")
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
