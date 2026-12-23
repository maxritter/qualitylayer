const SPACE = /\s/
const BREAK = /[\r\n\u2028\u2029]/

function afterSpace(text: string, start: number): number {
  while (start < text.length && SPACE.test(text[start] ?? "")) start++
  return start
}

/** A captured single-line value may follow whitespace that bridges a line break. */
function lineBounds(text: string, start: number) {
  let firstBreak = text.length
  let lastWord = -1
  let wordBeforeLastBreak = -1
  for (let at = start; at < text.length; at++) {
    const char = text[at] ?? ""
    if (!SPACE.test(char)) lastWord = at
    if (BREAK.test(char)) {
      firstBreak = Math.min(firstBreak, at)
      wordBeforeLastBreak = lastWord
    }
  }
  return { firstBreak, wordBeforeLastBreak }
}

/** The first valid `**label** rest` row; optional closing punctuation belongs to the separator. */
export function boldParts(
  text: string,
  closingPunctuation = false,
): { label: string; rest: string } | null {
  if (!text.startsWith("**")) return null
  const bounds = lineBounds(text, 2)
  let close = text.indexOf("**", 3)
  while (close >= 0 && close < bounds.firstBreak) {
    let start = close + 2
    if (closingPunctuation && /[.:]/.test(text[start] ?? "")) start++
    if (start > bounds.wordBeforeLastBreak)
      return { label: text.slice(2, close), rest: text.slice(afterSpace(text, start)) }
    close = text.indexOf("**", close + 1)
  }
  return null
}

/** The two single-line values in `Before the fix …; after the fix …`. */
export function beforeAfterParts(text: string): { before: string; after: string } | null {
  const prefix = "before the fix"
  if (text.slice(0, prefix.length).toLowerCase() !== prefix) return null
  let start = prefix.length
  if (/[,:]/.test(text[start] ?? "")) start++
  start = afterSpace(text, start)
  const bounds = lineBounds(text, start)
  let separator = text.indexOf(";", start)
  while (separator >= 0 && separator < bounds.firstBreak) {
    let tail = afterSpace(text, separator + 1)
    const after = "after the fix"
    if (text.slice(tail, tail + after.length).toLowerCase() === after) {
      tail += after.length
      if (/[,:]/.test(text[tail] ?? "")) tail++
      if (tail > bounds.wordBeforeLastBreak)
        return {
          before: text.slice(start, separator),
          after: text.slice(afterSpace(text, tail)),
        }
    }
    separator = text.indexOf(";", separator + 1)
  }
  return null
}
