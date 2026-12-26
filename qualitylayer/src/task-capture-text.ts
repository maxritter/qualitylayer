// The words of a captured lesson: a finding's own sentence as its title, and its text without
// Markdown marks or paths of this computer.

import { replaceInlineLinksOnLines } from "./core/docs/inline-links.ts"
import { cutChars } from "./core/memory/ranking.ts"
import type { Task } from "./core/task/store.ts"

const TITLE_MAX = 120

export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim()

/** `src/a.ts:90-97` or `a.ts:12`, a code location a finding opens with; a bare `Node.js` is a word. */
const FILE = String.raw`[\w.@-]+\.[A-Za-z]\w{0,7}`
const LINES = String.raw`:\d+(?:[-–]\d+)?`
const LOCATION = String.raw`(?:(?:[\w.@-]+/)+${FILE}(?:${LINES})?|${FILE}${LINES})`
const CARD = String.raw`\[?[TAP]\d{1,3}\]?(?!\w)`
const SEPARATOR = String.raw`\s*(?:[:—–·]|-(?=\s))\s*`
const LEADING_LOCATIONS = new RegExp(
  String.raw`^${LOCATION}(?:\s*(?:&|,|and)\s*${LOCATION})*${SEPARATOR}`,
)
/**
 * `T5: `, `T5, T6 (amended): `, `P2 · `, `[P1] `, `T24's `: a card id or priority before the
 * sentence. A bare id needs its separator, so a name like `T3 Code` or `A4 paper` stays.
 */
const LEADING_CARDS = new RegExp(
  String.raw`^(?:${CARD}(?:\s*(?:&|,|and)\s*${CARD})*(?:['’]s\s+|(?:\s*\([^)]{0,20}\))?${SEPARATOR})|\[[TAP]\d{1,3}\]\s*)`,
)
const CARD_REFS = new RegExp(String.raw`\s*\(${CARD}(?:\s*,\s*${CARD})*\)`, "g")

/**
 * A captured title is the finding's own sentence: the code locations, priority and card ids it
 * opens with mean nothing outside the task and only add false word matches. The content keeps them.
 */
function plainTitle(text: string): string {
  let title = text.replace(CARD_REFS, "")
  for (let pass = 0; pass < 2; pass++)
    title = title.replace(LEADING_CARDS, "").replace(LEADING_LOCATIONS, "")
  if (!/\p{L}/u.test(title)) return text
  return title.charAt(0).toUpperCase() + title.slice(1)
}

export function headline(text: string): string {
  const first = plainTitle(oneLine(text)).split(/(?<=[.!?])\s/)[0] ?? ""
  if (first.length <= TITLE_MAX) return first
  const cut = cutChars(first, TITLE_MAX)
  let boundary = cut.length - 1
  while (boundary >= 0 && !/\s/.test(cut.charAt(boundary))) boundary--
  return boundary < 0 ? "" : cut.slice(0, boundary).trim()
}

const LINE_SEP_RE = /^([^\S\r\n\u2028\u2029]*(?:\d+[.)][ \t]+)?)\[P\d\][ \t]*/gim

/** Normalize before the review parser clips its headline, so a local link cannot consume it. */
export function lessonText(text: string, task: Task): string | null {
  const root = task.repoRoot.replace(/[\\/]$/, "")
  const local = text
    .replaceAll(`file://${root}/`, "")
    .replaceAll(`${root}/`, "")
    .replaceAll(`${root}\\`, "")
  // A path outside this repository has no honest repository-relative replacement.
  if (/(?:\/Users\/|\/home\/|[A-Z]:[\\/]Users[\\/]|~[\\/])/i.test(local)) return null
  const links = replaceInlineLinksOnLines(local, (label, target) =>
    /^(?:https?:|mailto:)/i.test(target) ? `${label} (${target})` : target,
  )
  return links
    .replace(LINE_SEP_RE, "$1")
    .replace(
      /`([^`\n]+)`|\*\*([^\n]+?)\*\*|(?<![\w/])__([^_\n]+)__(?![\w.])/g,
      (_, code: string | undefined, strong: string | undefined, emphasis: string | undefined) =>
        code ?? strong ?? emphasis ?? "",
    )
    .trim()
}
