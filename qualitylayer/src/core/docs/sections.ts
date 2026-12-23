// A task document cut into its sections, each with where the App shows it (`show`) and who writes
// it (`writer`), as the document's schema says. The step page and the Reader are two renderings of
// this one cut: the step page draws the `lead` sections and each `lead-folded` one as a fold (in both
// readings), the Reader every section in file order, the `detail` ones dimmed. Pure and free of the
// server, so the demo uses it too.

import { headingSlug, headingSlugger } from "./anchor.ts"
import { parseDoc } from "./frontmatter.ts"

/** The part of a schema's section the cut reads. */
export type SectionRule = {
  heading: string
  pattern?: string
  show?: "lead" | "detail" | "lead-folded"
  writer?: "agent" | "ql" | "helpers"
}

export type DocSection = {
  /** The second-level heading's words. */
  title: string
  anchor?: string
  /** The section as written, its heading line first, up to the next second-level heading. */
  markdown: string
  show: NonNullable<SectionRule["show"]>
  writer: NonNullable<SectionRule["writer"]>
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

/**
 * How the sections of documents written before the drawn page show. No schema asks for them any more;
 * the tasks that have them read as they always did.
 */
export const EARLIER_SHOW: Readonly<Partial<Record<string, "lead" | "lead-folded">>> = {
  "Success measure": "lead",
  Problem: "lead",
  Diagrams: "lead",
  Interface: "lead",
  "Rollout and operations": "lead",
  "First release": "lead-folded",
  "Must keep working": "lead-folded",
  "Decisions made for you": "lead-folded",
  Later: "lead-folded",
  Launch: "lead-folded",
  "Worth it when": "lead-folded",
  Reference: "lead-folded",
  "Current system": "lead-folded",
  "Data and interfaces": "lead-folded",
  "Engineering decisions": "lead-folded",
  Assumptions: "lead-folded",
}

const matches = (rule: SectionRule, title: string): boolean =>
  rule.pattern !== undefined ? new RegExp(rule.pattern).test(title) : rule.heading === title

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

/**
 * Cut `markdown` (frontmatter left out) at its second-level headings. A heading inside a fenced
 * block is not one. A section the schema does not list is the agent's and folds: the step page
 * shows it closed, never as bare text, and the Reader holds it whole. Without a schema (still
 * loading) every section leads, as written.
 */
export function splitSections(
  markdown: string,
  rules: readonly SectionRule[],
): { preamble: string; sections: DocSection[] } {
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
    const rule = rules.find((r) => matches(r, start.title))
    const anchor = next(start.title)
    return {
      title: start.title,
      ...(anchor === headingSlug(start.title) ? {} : { anchor }),
      // Every piece but the last keeps the newline that joined it to the next, so the cut puts back together.
      markdown: piece(start.at, end) + (end < lines.length ? "\n" : ""),
      show:
        rule?.show ?? (rules.length === 0 ? "lead" : (EARLIER_SHOW[start.title] ?? "lead-folded")),
      writer: rule?.writer ?? "agent",
    }
  })
  return { preamble: piece(0, first) + (first < lines.length ? "\n" : ""), sections }
}
