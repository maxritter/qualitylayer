import { itemsOf } from "./plan-items.ts"

export type DiagramKind = "before-after" | "flow" | "sequence" | "state"

export type DiagramItem = {
  id: string
  /** The choice's heading or a title derived from its caption. */
  title: string
  kind: DiagramKind
  /** The Mermaid source. */
  code: string
  /** The one caption line under it; empty when none was written. */
  caption: string
}

const diagramKind = (code: string, title: string): DiagramKind => {
  const first = code.trim().split(/\s+/)[0] ?? ""
  if (first.startsWith("sequenceDiagram")) return "sequence"
  if (first.startsWith("stateDiagram")) return "state"
  return /before\b.*\bafter|today/i.test(title) ? "before-after" : "flow"
}

const KIND_WORDS: Record<DiagramKind, string> = {
  "before-after": "Before and after",
  flow: "Flow",
  sequence: "Sequence",
  state: "States",
}

const GENERIC_DIAGRAM_TITLE = /^(?:diagram|flow(?:chart)?|sequence(?: diagram)?|states?)(?: \d+)?$/i

/** Read the label of a caption's simple inline link; leave other bracketed text as written. */
function captionLinkLabels(caption: string): string {
  const pieces: string[] = []
  let from = 0
  let open = -1
  let cursor = 0
  while (cursor < caption.length) {
    const at = cursor++
    if (caption[at] === "[" && open < 0) open = at
    if (caption[at] !== "]" || open < 0) continue
    const label = open
    open = -1
    if (at === label + 1 || caption[at + 1] !== "(") continue
    const end = caption.indexOf(")", at + 2)
    if (end < 0) break
    if (end === at + 2) continue
    pieces.push(caption.slice(from, label), caption.slice(label + 1, at))
    from = end + 1
    cursor = from
  }
  pieces.push(caption.slice(from))
  return pieces.join("")
}

/** Use a short clause before a colon or sentence end as a concise tab title, never duplicating a long caption. */
function titleFromCaption(caption: string): string {
  const words = captionLinkLabels(caption).trim()
  if (words === "") return ""
  const colon = words.indexOf(": ")
  if (colon > 2 && colon <= 48) return words.slice(0, colon).trim()
  const sentence = words.search(/[.!?] /)
  const title = sentence < 0 ? words : words.slice(0, sentence + 1)
  if (title.length <= 72) return title.replace(/[.!?]$/, "")
  const edge = title.slice(0, 73)
  const end = edge.lastIndexOf(" ")
  const short = (end < 0 ? edge : edge.slice(0, end)).trimEnd()
  return `${short}…`
}

/** Every choice has a distinct accessible name, even for identical legacy headings and captions. */
function distinctTitle(title: string, used: Set<string>): string {
  let chosen = title
  let occurrence = 1
  while (used.has(chosen.toLowerCase())) chosen = `${title} (${++occurrence})`
  used.add(chosen.toLowerCase())
  return chosen
}

const FRONTMATTER = /^\s*---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

/**
 * A Mermaid `title:` in the source's front matter, taken out: the tab already names the figure, so the
 * diagram never draws the same words a second time under it. Other front matter (a config) stays.
 */
export function splitMermaidTitle(code: string): { title: string; code: string } {
  const front = FRONTMATTER.exec(code)
  const inner = front?.[1]
  if (front === null || inner === undefined) return { title: "", code }
  const lines = inner.split(/\r?\n/)
  const titleIdx = lines.findIndex((line) => line.startsWith("title:"))
  if (titleIdx < 0) return { title: "", code }
  const rawValue = (lines[titleIdx] ?? "").slice(6).trim()
  const title = rawValue.replace(/^(["'])(.*)\1$/, "$2")
  const rest = lines
    .filter((_, idx) => idx !== titleIdx)
    .join("\n")
    .trim()
  const body = code.slice(front[0].length)
  return { title, code: rest === "" ? body : `---\n${rest}\n---\n${body}` }
}

/** The Diagrams section's pictures, in the order written: one tab each. */
export function diagramsOf(markdown: string): DiagramItem[] {
  const out: DiagramItem[] = []
  const used = new Set<string>()
  const counts = new Map<DiagramKind, number>()
  for (const item of itemsOf(markdown)) {
    if (item.fence?.lang !== "mermaid") continue
    const { title: drawnTitle, code } = splitMermaidTitle(item.fence.text)
    const kind = diagramKind(code, item.title ?? drawnTitle)
    const ordinal = (counts.get(kind) ?? 0) + 1
    counts.set(kind, ordinal)
    const heading = item.title?.trim() || drawnTitle
    const captionTitle = titleFromCaption(item.caption)
    const written = heading && !GENERIC_DIAGRAM_TITLE.test(heading) ? heading : ""
    const title = written && !used.has(written.toLowerCase()) ? written : captionTitle || written
    out.push({
      id: `d${out.length + 1}`,
      title: distinctTitle(title || `${KIND_WORDS[kind]} ${ordinal}`, used),
      kind,
      code,
      caption: item.caption,
    })
  }
  return out
}
