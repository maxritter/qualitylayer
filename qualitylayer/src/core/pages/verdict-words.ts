import { isLineText } from "../text-boundaries.ts"

/**
 * A reviewer's verdict line in words: `APPROVE` → "approved", `REVISE: 1 items` → "asked for 1
 * change", `BLOCK: reason` → "blocked: reason". Never the reviewer's protocol word itself.
 */
export function verdictWords(verdict: string | null): string | null {
  if (verdict === null) return null
  const text = verdict.trim()
  if (/^APPROVE\b/.test(text)) return "approved"
  const revise = text.match(/^REVISE\b[:\s]*(\d+)?/)
  if (revise !== null) {
    const n = revise[1] === undefined ? null : Number(revise[1])
    return n === null ? "asked for changes" : `asked for ${n} ${n === 1 ? "change" : "changes"}`
  }
  const block = /^BLOCK\b[:\s]*/.exec(text)
  if (block !== null) {
    const reason = text.slice(block[0].length)
    if (isLineText(reason)) return reason ? `blocked: ${reason}` : "blocked"
  }
  return text
}
