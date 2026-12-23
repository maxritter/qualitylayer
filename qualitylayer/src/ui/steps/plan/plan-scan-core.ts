// Low-level linear scanners and standalone line readers for the Plan page.

export const isSpace = (char: string | undefined): boolean => char !== undefined && /\s/.test(char)

/** `.` stops at these: the line terminators of JavaScript's regular expressions. */
const BREAKS = new Set(["\n", "\r", String.fromCharCode(0x2028), String.fromCharCode(0x2029)])
export const isBreak = (char: string | undefined): boolean => char !== undefined && BREAKS.has(char)

/** The first index at or after `from` that is not whitespace (`\s`). */
export function skipSpace(text: string, from: number): number {
  let at = from
  while (at < text.length && isSpace(text[at])) at++
  return at
}

export function lastBreak(text: string): number {
  for (let at = text.length - 1; at >= 0; at--) if (isBreak(text[at])) return at
  return -1
}

export function firstBreak(text: string, from = 0): number {
  for (let at = from; at < text.length; at++) if (isBreak(text[at])) return at
  return text.length
}

/** `\s*(.*)$` from `from`: the captured rest, or undefined when a line break follows it. */
export function restOfLine(text: string, from: number, last: number): string | undefined {
  const start = skipSpace(text, from)
  return last < start ? text.slice(start) : undefined
}

const VERDICTS = ["APPROVE", "REVISE", "BLOCK"] as const

/**
 * The length of the verdict word at the start of a review summary, as
 * `/^(APPROVE|REVISE\b[^·]*?|BLOCK\b[^·]*?)(?=\s*·|$)/` matched it; -1 when it matched nothing.
 */
export function verdictLength(summary: string): number {
  const word = VERDICTS.find((verdict) => summary.startsWith(verdict))
  if (word === undefined) return -1
  const end = word.length
  if (word === "APPROVE")
    return end === summary.length || summary[skipSpace(summary, end)] === "·" ? end : -1
  if (/\w/.test(summary[end] ?? "")) return -1
  const dot = summary.indexOf("·", end)
  if (dot < 0) return summary.length
  let start = dot
  while (start > end && isSpace(summary[start - 1])) start--
  return start
}

const ARTIFACT = "**Artifact:"

function sliceArtifactName(text: string, name: number, close: number): string | undefined {
  for (let start = name; start >= 0; start--) {
    if (start < name && text[start] === "\n") return undefined
    const end = text[close - 1] === "." && close - 1 > start ? close - 1 : close
    if (end > start) return text.slice(start, end)
  }
  return undefined
}

// The still's name, or undefined: what this gave (its source would end a block comment):
//   /^\*\*Artifact:\s*([^*\n]+?)\.?\*\*/.exec(raw)?.[1]
export function artifactName(raw: string): string | undefined {
  if (!raw.startsWith(ARTIFACT)) return undefined
  const text = raw.slice(ARTIFACT.length)
  const name = skipSpace(text, 0)
  let close = name
  while (close < text.length && text[close] !== "*" && text[close] !== "\n") close++
  if (!text.startsWith("**", close)) return undefined
  // `\s*` gives back one space at a time; the name then starts inside the spaces.
  return sliceArtifactName(text, name, close)
}
