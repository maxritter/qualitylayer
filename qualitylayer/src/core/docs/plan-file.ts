// 01-plan.md as a task starts with it: the agreement's headings, the two sections QualityLayer writes
// itself, and last what the approval also covers (the project's checks and what crosses a boundary).

import { sectionText } from "./build-log-edit.ts"
import { parseMarkers } from "./markers.ts"

/** The sections with the agreement's own words; the App reads them as the Plan's lead. */
export const AGREEMENT_SECTIONS: readonly string[] = [
  "Summary",
  "Done means",
  "Scope",
  "Approach",
  "Out",
  "Decisions",
]

const OWN = [
  { marker: "decided-by-you", heading: "Decided with you" },
  { marker: "reviews", heading: "Reviews" },
] as const

const CHECKS = "Checks"
const NO_CHECKS = "none (name each command in backticks)"

const ownSection = ({ marker, heading }: (typeof OWN)[number]): string =>
  `## ${heading}\n\n<!-- ql:${marker} -->\n<!-- /ql:${marker} -->\n`

/** What the approval covers beside the words: the commands QualityLayer runs, and any boundary crossed. */
export function checksSection(commands: readonly string[]): string {
  const checks =
    commands.length > 0 ? commands.map((command) => `\`${command}\``).join(" · ") : NO_CHECKS
  return `## ${CHECKS}\n\n**Trust boundary:** none\n\n**Project checks:** ${checks}\n`
}

/** The body of a new Plan. */
export function newPlan(title: string, commands: readonly string[]): string {
  const headings = ["Summary", "Done means", "Out", "Decisions"].map((name) => `## ${name}\n`)
  return [`# ${title}\n`, ...headings, ...OWN.map(ownSection), checksSection(commands)].join("\n")
}

/**
 * The Plan with QualityLayer's own sections back where an agent wrote the whole file without them, and
 * without the headings it left empty.
 */
export function mendedPlan(body: string): string {
  const { markers } = parseMarkers(body)
  const lost = OWN.filter(({ marker }) => !markers.some(({ name }) => name === marker))
  let text = body
  for (const heading of ["Out", "Decisions"])
    if (new RegExp(`^## ${heading}\\s*$`, "m").test(text) && sectionText(text, heading) === "")
      text = text.replace(new RegExp(`^## ${heading}\\s*\\n+`, "m"), "")
  if (lost.length === 0) return text
  const added = lost.map(ownSection).join("\n")
  const at = text.search(new RegExp(`^## ${CHECKS}\\s*$`, "m"))
  return at === -1
    ? `${text.trimEnd()}\n\n${added}`
    : `${text.slice(0, at)}${added}\n${text.slice(at)}`
}
