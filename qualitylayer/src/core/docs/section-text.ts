// The text under one heading of a document.

import { sectionRanges } from "./rules/types.ts"

/** Until version 17: what a template of 16.0 left where an optional section could go. */
export const OPTIONAL_SLOT_LINE =
  /^<!-- optional section (?:here, only when there is content: "(.+)"|"([^"]+)": write it .+) -->$/

/** The text under a `## heading`, without the heading, trimmed; "" when absent. */
export function sectionText(markdown: string, heading: string): string {
  const range = sectionRanges(markdown).find((r) => r.heading === heading)
  if (range === undefined) return ""
  return markdown
    .split(/\r?\n/)
    .slice(range.start, range.end - 1)
    .filter((line) => !OPTIONAL_SLOT_LINE.test(line))
    .join("\n")
    .trim()
}
