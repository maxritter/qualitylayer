import { isLineText, skipWhitespace } from "../text-boundaries.ts"

/** Read a trimmed record value after a greedy separator, without crossing a line ending. */
export function recordLineTail(
  text: string,
  after: number,
  minimumSpace: number,
  allowEmpty = false,
): string | null {
  const start = skipWhitespace(text, after)
  if (start - after < minimumSpace) return null
  if (start < text.length) {
    const value = text.slice(start)
    return isLineText(value) ? value.trimEnd() : null
  }
  if (allowEmpty) return ""
  // The separator can give back the last character for a required whitespace-only value.
  return start > after + minimumSpace && isLineText(text.charAt(start - 1)) ? "" : null
}

export function findingAnswerLine(
  line: string,
): { stance?: "taken" | "kept" | "ask"; text: string } | null {
  const prefix =
    /^\s*(?:[-*>]\s*)?\*{0,2}Answer(?::\*{0,2}|\*{0,2}(?=:|\s+(?:Taken|Kept|Ask)\b))/i.exec(line)
  if (prefix === null) return null
  let at = skipWhitespace(line, prefix[0].length)
  const state = /^(Taken|Kept|Ask)\b/i.exec(line.slice(at))?.[0]
  if (state !== undefined) at = skipWhitespace(line, at + state.length)
  if (/[·:—–-]/.test(line.charAt(at))) at++
  const text = recordLineTail(line, at, 0, true)
  const stance = state?.toLowerCase() as "taken" | "kept" | "ask" | undefined
  return text === null ? null : { stance, text }
}
