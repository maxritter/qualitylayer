// The pull request's description, made from the Verify file (03-verify.md) for someone who reads it on
// GitHub: why, what changed, the diagrams, and in one line how much was proven. What only means something
// in QualityLayer stays in the file: the agreed points one by one, the stages of the checks, the Plan's
// scope, *Ship*, notes for the agents, and links into the task's folder, which nobody there can open. A
// part nobody wrote is left out rather than named empty. A result page the agent drew is written out
// instead (`pageBody`): it already leaves QualityLayer's own work out.

import { sectionRanges } from "../docs/rules/types.ts"
import { forReaders } from "../integrations/for-readers.ts"
import { PROOF_HEADING } from "../proof-words.ts"
import { rootOf } from "../stop/markdown-drawings.ts"
import { lineOf } from "../stop/markdown-inline.ts"
import { readWithin } from "../stop/markdown-nodes.ts"
import { forGitHub } from "./pr-markdown.ts"

/** Sections that report QualityLayer's own work, not the change; what is left open is told for others. */
const INTERNAL: ReadonlySet<string> = new Set([
  "Code",
  "Checks",
  "Changed from the Plan",
  "Left open",
])

export const section = (heading: string, text: string) =>
  text.trim() === "" ? "" : `## ${heading}\n\n${text.trim()}`

/** Why in its own words, then its release-note lines as what changed. */
function whyAndWhat(text: string): string[] {
  const lines = text.split("\n")
  const first = lines.findIndex((line) => line.startsWith("- "))
  if (first === -1) return [section("Why", text)]
  return [
    section("Why", lines.slice(0, first).join("\n")),
    section("What changed", lines.slice(first).join("\n")),
  ]
}

function partsOf(heading: string, text: string, facts: string): string[] {
  if (INTERNAL.has(heading)) return []
  if (heading === "Why") return whyAndWhat(text)
  return [heading === "Done means" ? section(PROOF_HEADING, facts) : section(heading, text)]
}

/** Cleaned between two passes: a heading that held only a comment or a drawn artifact goes with it. */
const forPublic = (markdown: string): string => forReaders(forGitHub(forReaders(markdown)))

const bare = (words: string): string =>
  words
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()

/** The page's main heading where it says more than the task's title, which a pull request already carries. */
export function ownHeading(page: string, title: string): string {
  const body = rootOf(page, {})
  const heading = body && readWithin(body).find(({ tagName }) => tagName === "h1")
  const words = heading ? lineOf(heading.childNodes, "markdown") : ""
  return bare(title).startsWith(bare(words)) || bare(words).startsWith(bare(title)) ? "" : words
}

/** The result page's text (core/stop/markdown.ts) as a pull request's description. */
export const pageBody = (text: string): string => forPublic(text)

/**
 * The description of a task's pull request, from its Verify file; empty when nothing in it is written.
 * `facts`: the facts line (`StopFacts.words`), over what was proven.
 */
export function pullRequestBody(review: string, facts = ""): string {
  const text = forPublic(review)
  const lines = text.split("\n")
  const sections = sectionRanges(text)
  if (sections.length === 0) return `${text.trim()}\n`
  const textOf = ({ start, end }: { start: number; end: number }) =>
    lines.slice(start, end - 1).join("\n")
  const parts: string[] = []
  for (const found of sections) {
    if (found.heading === "Ship") break
    parts.push(...partsOf(found.heading, textOf(found), facts))
  }
  return `${parts.filter(Boolean).join("\n\n")}\n`
}

/** The first paragraph of the Plan's Summary, or of the Verify file's Why; empty when none is written. */
export function planSummary(plan: string): string {
  const found = sectionRanges(plan).find(({ heading }) => /^(?:Why|Goal|Summary)$/i.test(heading))
  if (found === undefined) return ""
  const text = plan
    .split(/\r?\n/)
    .slice(found.start, found.end - 1)
    .join("\n")
  return forGitHub(text).split(/\n\s*\n/)[0] ?? ""
}
