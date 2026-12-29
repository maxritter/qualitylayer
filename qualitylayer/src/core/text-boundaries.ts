/** Remove only the requested ending characters, keeping every other part of the text. */
export function trimEndCharacters(text: string, characters: string): string {
  return trimEndWhile(text, (character) => characters.includes(character))
}

export function trimEndWhile(text: string, matches: (character: string) => boolean): string {
  let end = text.length
  while (end > 0 && matches(text.charAt(end - 1))) end--
  return text.slice(0, end)
}

export function trimEdgeCharacters(text: string, characters: string): string {
  let start = 0
  while (start < text.length && characters.includes(text.charAt(start))) start++
  return trimEndCharacters(text.slice(start), characters)
}

/** A model id without the `[1m]` some agents end it with. */
export function withoutBracketTail(text: string): string {
  const at = text.endsWith("]") ? text.lastIndexOf("[") : -1
  return at < 0 ? text : text.slice(0, at)
}

/** Normalize CR/LF and strip trailing spaces or tabs from each logical line used in a fingerprint. */
export function normalizedLineEnds(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[^\n\u2028\u2029]+/g, (line) => trimEndCharacters(line, " \t"))
}

export function skipWhitespace(text: string, at: number): number {
  while (at < text.length && /\s/.test(text.charAt(at))) at++
  return at
}

export function lastLineBreak(text: string): number {
  return Math.max(
    text.lastIndexOf("\r"),
    text.lastIndexOf("\n"),
    text.lastIndexOf("\u2028"),
    text.lastIndexOf("\u2029"),
  )
}

/** JavaScript's dot excludes these four line terminators. */
export function isLineText(text: string): boolean {
  return !/[\r\n\u2028\u2029]/.test(text)
}

/** The lazy nonempty line tail after a greedy whitespace separator, without its trailing whitespace. */
export function trimmedLineTail(text: string, at: number, minimumSpace: number): string | null {
  const start = skipWhitespace(text, at)
  if (start - at < minimumSpace) return null
  if (start < text.length) {
    const tail = text.slice(start).trimEnd()
    return isLineText(tail) ? tail : null
  }
  // An all-whitespace tail still needs one character for dot; the separator gives its last one back.
  for (let end = text.length - 1; end >= at + minimumSpace; end--)
    if (isLineText(text.charAt(end))) return text.charAt(end)
  return null
}

/** The group of `\s{minimumSpace,}(.+)$` at `at`, found without backtracking: greedy separator, then the rest of the line. */
export function separatedLineTail(text: string, at: number, minimumSpace: number): string | null {
  const start = skipWhitespace(text, at)
  if (start - at < minimumSpace) return null
  if (start < text.length) {
    const tail = text.slice(start)
    return isLineText(tail) ? tail : null
  }
  // An all-whitespace rest gives its last character back to `.+`.
  if (text.length - at <= minimumSpace) return null
  const last = text.charAt(text.length - 1)
  return isLineText(last) ? last : null
}

/** A fence's `\s*\n` at `at`: the index after the whitespace run's last newline before `limit`, or -1. */
export function fenceBodyStart(text: string, at: number, limit = text.length): number {
  let body = -1
  for (let i = at; i < text.length && /\s/.test(text.charAt(i)); i++) {
    if (text.charAt(i) === "\n" && i < limit) body = i + 1
  }
  return body
}

/** Exact backtick runs close one another; unmatched runs stay prose. */
export function codeEnds(text: string): Map<number, number> {
  const runs: { start: number; end: number }[] = []
  for (let at = 0; at < text.length; ) {
    if (text[at] !== "`") {
      at++
      continue
    }
    const start = at
    while (text[at] === "`") at++
    runs.push({ start, end: at })
  }
  const next = new Map<number, number>()
  const ends = new Map<number, number>()
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i]
    if (!run) continue
    const width = run.end - run.start
    const close = next.get(width)
    if (close !== undefined) ends.set(run.start, close)
    next.set(width, run.end)
  }
  return ends
}

/**
 * `mark` as a plain character of Markdown. The backslashes right before it are doubled, or the last of
 * them would undo the one added here.
 */
export const escapeMark = (text: string, mark: "|" | "]"): string =>
  text.replace(mark === "|" ? /(?<!\\)(\\*)\|/g : /(?<!\\)(\\*)\]/g, `$1$1\\${mark}`)

/** `text` as it is, inside a regular expression. */
export const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)

/**
 * `value` as a literal inside generated JavaScript. JSON alone is not enough there: `</script>` would end
 * the script around it.
 */
export const inCode = (value: unknown): string =>
  (JSON.stringify(value) ?? "undefined").replace(
    /[<>\u2028\u2029]/g,
    (mark) => `\\u${mark.charCodeAt(0).toString(16).padStart(4, "0")}`,
  )
