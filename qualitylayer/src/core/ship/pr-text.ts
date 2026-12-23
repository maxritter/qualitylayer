// The pull request's description, made from the Verify file (03-verify.md) for someone who reads it on
// GitHub: why, what changed, the diagrams, and how each point was proven. What only means something in
// QualityLayer stays in the file: the counts and stages of the checks, the Plan's scope, *Ship*, notes
// for the agents, and links into the task's folder, which nobody there can open. A part nobody wrote,
// or a point no run has proven, is left out rather than named empty. A result page the agent drew is
// written out instead (`pageBody`): it already leaves QualityLayer's own work out.

import { proseLines, sectionRanges } from "../docs/rules/types.ts"
import { forReaders } from "../integrations/for-readers.ts"
import { type ReadStep, readProof } from "../proof-words.ts"

/** Sections that report QualityLayer's own work, not the change. */
const INTERNAL: ReadonlySet<string> = new Set(["Code", "Checks", "Changed from the Plan"])

const LOCAL = "(?!https?:|mailto:|#)[^)\\s]+"
/** An evidence file at the end of a proven step, with the run it came from. */
const CITED = /(?: · (?:`(?:evidence|records|artifacts|assets)\/[^`]+`(?:, )?)+)(?: · run \d+)?$/

/** A path on this computer, or a scratch folder: a command that names one cannot be run by a reader. */
const ON_THIS_COMPUTER =
  /(?:^|[\s'"=(])(?:~\/|\/(?:private|tmp|var|home|Users|root)\/|[A-Za-z]:[\\/])/

/** Markdown without comments, drawn artifacts and links into the task's folder; code blocks as written. */
function forGitHub(markdown: string): string {
  const prose = new Set(proseLines(markdown).map((line) => line.line))
  const kept: string[] = []
  let hidden: "comment" | "artifact" | null = null
  for (const [index, line] of markdown.replace(/\r\n?/g, "\n").split("\n").entries()) {
    if (!prose.has(index + 1)) {
      if (hidden === null) kept.push(line)
      continue
    }
    if (hidden === "artifact") {
      if (/<!--\s*\/ql:artifact\s*-->/.test(line)) hidden = null
      continue
    }
    const from: string = hidden === "comment" ? line.replace(/^.*?-->/, "") : line
    if (hidden === "comment" && from === line) continue
    if (/<!--\s*ql:artifact\b/.test(from)) {
      hidden = "artifact"
      continue
    }
    const text: string = from.replace(/<!--[\s\S]*?-->/g, "")
    hidden = text.includes("<!--") ? "comment" : null
    keepShown(kept, line, text)
  }
  return kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/** Keeps what a reader on GitHub can see of a line; `text` is the line without its comments. */
function keepShown(kept: string[], line: string, text: string): void {
  const shown = text
    .replace(/<!--.*$/, "")
    .replace(new RegExp(`!\\[[^\\]]*\\]\\(${LOCAL}\\)`, "g"), "")
    .replace(new RegExp(`\\[([^\\]]*)\\]\\(${LOCAL}\\)`, "g"), "$1")
  if (shown.trim() !== "" || line.trim() === "") kept.push(shown.trimEnd())
  else if (/!\[/.test(text)) dropLead(kept)
}

/** The line that led to a picture which stays here, "The running app, as built:", leads nowhere. */
function dropLead(kept: string[]): void {
  const last = kept.findLastIndex((line) => line.trim() !== "")
  if (kept[last]?.trimEnd().endsWith(":")) kept.length = last
}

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

/** A proven step for a reader: what was run and what it showed, without where QualityLayer keeps it. */
function stepWords(step: ReadStep): string {
  const text = step.text.replace(CITED, "")
  if (step.person) return `${text} · confirmed by hand`
  const { check } = step
  return check === undefined || ON_THIS_COMPUTER.test(check) || text.includes(`\`${check}\``)
    ? text
    : `${text} · checked with \`${check}\``
}

const stepLines = (step: ReadStep, indent: string): string[] => [
  `${indent}- ${stepWords(step)}`,
  ...(step.before === undefined ? [] : [`${indent}  - ${step.before.replace(CITED, "")}`]),
]

/**
 * Done means for a reader: each proven point with what was run for it and what that showed. A point
 * with an open step is not named; its proven steps stand on their own.
 */
function proven(text: string): string {
  return readProof(text)
    .flatMap(({ title, steps }) => {
      const shown = steps.filter((step) => step.proven)
      if (title === null || shown.length < steps.length)
        return shown.flatMap((step) => stepLines(step, ""))
      if (steps.length === 0) return []
      return [`- **${title}**`, ...shown.flatMap((step) => stepLines(step, "  "))]
    })
    .join("\n")
}

function partsOf(heading: string, text: string, facts: string): string[] {
  if (INTERNAL.has(heading)) return []
  if (heading === "Why") return whyAndWhat(text)
  if (heading !== "Done means") return [section(heading, text)]
  const shown = proven(text)
  return [section("How it was proven", shown && facts ? `${facts}\n\n${shown}` : shown)]
}

/** Cleaned between two passes: a heading that held only a comment or a drawn artifact goes with it. */
const forPublic = (markdown: string): string => forReaders(forGitHub(forReaders(markdown)))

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
