// The words of one line of a reviewer's answer, apart from its marks. Such a text can be long and odd, so a
// line is read from its start, piece by piece: no pattern here has two ways to match the same characters.

/** `- `, `> `, `## ` before the words. */
const LIST_MARK = /^(?:[>*•+-]|#{1,6})(?=\s)/
export const DASHES = "–—-"

/** What follows `word` at the start of `text`, whatever its case; null where it does not stand there. */
export const after = (text: string, word: string): string | null =>
  text.slice(0, word.length).toLowerCase() === word ? text.slice(word.length) : null

export const startsWithOne = (text: string, marks: string): boolean =>
  text !== "" && marks.includes(text.charAt(0))

/** The words behind a dash that stands free between two spaces; null for any other text. */
export function behindDash(text: string): string | null {
  const told = text.trimStart()
  const free = told !== text && startsWithOne(told, DASHES)
  const words = told.slice(1)
  return free && words.trimStart() !== words ? words.trimStart() : null
}

/** Without the full stops, exclamation marks and spaces at its end. */
export function withoutEnd(text: string): string {
  let end = text.length
  while (end > 0 && /[\s.!]/.test(text.charAt(end - 1))) end--
  return text.slice(0, end)
}

/** A table's cell as it reads in a line: a tick is a pass, a cross a fail. */
function cellWords(cell: string): string {
  const words = cell.trim()
  const verdict = { "✅": " pass:", "❌": " fail:" }[words.charAt(0)]
  const told =
    verdict === undefined
      ? words
      : words
          .slice(1)
          .replace(/^\uFE0F/, "")
          .trimStart()
  return `${verdict ?? " —"}${told === "" ? "" : ` ${told}`}`
}

/** A line without its list mark, table bars and emphasis. */
export function plain(line: string): string {
  let rest = line.trimStart()
  for (let mark = LIST_MARK.exec(rest); mark !== null; mark = LIST_MARK.exec(rest))
    rest = rest.slice(mark[0].length).trimStart()
  rest = rest.trimEnd()
  if (rest.startsWith("|")) rest = rest.slice(1).trim()
  if (rest.endsWith("|")) rest = rest.slice(0, -1).trim()
  const [first = "", ...cells] = rest.split("|")
  const words = [first.trimEnd(), ...cells.map(cellWords)].join("")
  return words.replaceAll("**", "").replaceAll("__", "").trim()
}
