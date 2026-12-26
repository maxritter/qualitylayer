// The escape sequences a terminal's output carries beside its words. One pass over the text finds
// each by its first character, so output of any length and shape is read once.

const ESCAPE = "\u001b"
const BELL = "\u0007"

/** Where the sequence whose escape character stands at `at` ends; null when it is none of this kind. */
export type SequenceEnd = (text: string, at: number) => number | null

/** Colours, cursor moves and modes: `ESC [`, parameters, one closing character. */
export const controlEnd: SequenceEnd = (text, at) => {
  const sequence = /\[[0-?]*[ -/]*[@-~]/y
  sequence.lastIndex = at + 1
  return sequence.test(text) ? sequence.lastIndex : null
}

/** Titles and links: `ESC ]`, words, closed by a bell or by `ESC \`. */
export const commandEnd: SequenceEnd = (text, at) => {
  if (text[at + 1] !== "]") return null
  let end = at + 2
  while (end < text.length && text[end] !== BELL && text[end] !== ESCAPE) end++
  if (text[end] === BELL) return end + 1
  return text.startsWith(`${ESCAPE}\\`, end) ? end + 2 : null
}

/** An escape character and one more: `ESC M`. */
export const shortEnd: SequenceEnd = (text, at) =>
  /[@-_]/.test(text[at + 1] ?? "") ? at + 2 : null

/** The text without its sequences of these kinds, the first kind that fits deciding; other escape characters stay. */
export function withoutSequences(text: string, kinds: readonly SequenceEnd[]): string {
  let plain = ""
  let from = 0
  let at = text.indexOf(ESCAPE)
  while (at !== -1) {
    let end: number | null = null
    for (const kind of kinds) end ??= kind(text, at)
    if (end !== null) {
      plain += text.slice(from, at)
      from = end
    }
    at = text.indexOf(ESCAPE, end ?? at + 1)
  }
  return plain + text.slice(from)
}
