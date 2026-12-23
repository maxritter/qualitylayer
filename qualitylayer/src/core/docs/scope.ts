// The Plan's Scope cut at its `### ` headings, for everyone who reads it: the page, the review, the
// items and the repositories an approval covers. Pure and browser-safe.

import { trimEndCharacters } from "../text-boundaries.ts"

export type ScopeSide = "in" | "out"

const SIDES = new Map<string, ScopeSide>([
  ["in", "in"],
  ["in scope", "in"],
  ["out", "out"],
  ["out of scope", "out"],
])

/** `In` and `In scope`, `Out` and `Out of scope`, in any case; any other words are neither. */
export const scopeSideOf = (words: string): ScopeSide | null =>
  SIDES.get(trimEndCharacters(words.trim(), "# \t:").replace(/\s+/g, " ").toLowerCase()) ?? null

export type ScopeText = {
  /** Whether Scope has any `### ` heading; one without is a plain list. */
  headed: boolean
  in: string
  out: string
}

/** What stands under each of Scope's two headings; what any other heading holds is on neither side. */
export function scopeText(section: string): ScopeText {
  const lines: Record<ScopeSide, string[]> = { in: [], out: [] }
  let headed = false
  let side: ScopeSide | null = null
  for (const line of section.split(/\r?\n/)) {
    if (/^ {0,3}###(?:\s|$)/.test(line)) {
      headed = true
      side = scopeSideOf(line.trimStart().slice(3))
    } else if (side !== null) lines[side].push(line)
  }
  return { headed, in: lines.in.join("\n"), out: lines.out.join("\n") }
}
