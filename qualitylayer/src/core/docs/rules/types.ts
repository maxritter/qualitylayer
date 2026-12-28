import type { ValidationError } from "../../../ctx.ts"
import { fencedLines } from "../fence-scanner.ts"

export const verr = (
  line: number,
  rule: string,
  message: string,
  fix_hint: string,
  severity: "error" | "warning" = "error",
): ValidationError => ({ line, rule, message, fix_hint, severity })

/** Lines of the document with their 1-based numbers, skipping fenced blocks. */
export function proseLines(markdown: string): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = []
  const fenced = fencedLines(markdown)
  markdown.split(/\r?\n/).forEach((text, index) => {
    if (!fenced.has(index + 1)) out.push({ text, line: index + 1 })
  })
  return out
}

/** A decision is the person's call when it says `late: true` (also `**Late:** true`). */
export const isYourCall = (text: string): boolean =>
  /^(?:\*\*late:\*\*|late:)\s*true\s*$/im.test(text.replace(/^\s+/gm, ""))

/** Line range [start, end) of each `## ` section, keyed by heading text. */
export function sectionRanges(markdown: string): { heading: string; start: number; end: number }[] {
  const lines = markdown.split(/\r?\n/)
  const ranges: { heading: string; start: number; end: number }[] = []
  proseLines(markdown).forEach(({ text, line }) => {
    const match = text.match(/^## (.+)$/)
    if (match?.[1] === undefined) return
    const last = ranges[ranges.length - 1]
    if (last !== undefined) last.end = line
    ranges.push({ heading: match[1].trim(), start: line, end: lines.length + 1 })
  })
  return ranges
}
