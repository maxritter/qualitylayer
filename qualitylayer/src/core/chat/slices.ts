// A Chat's slices document (`chat-slices.md`): one file, written by the Chat's agent for its helpers.
// `## Slice N: title`, each task `- [ ] T1 title` with its labels indented under it, and the slice's
// `**Validation:**` with its commands in backticks.

import { backticked } from "../docs/commands.ts"
import { fencedLines } from "../docs/fence-scanner.ts"

export type ChatCard = {
  id: string
  checked: boolean
  /** The card as its helper is handed it: the box line and everything under it. */
  text: string
}

export type ChatSlice = {
  n: number
  title: string
  cards: ChatCard[]
  validation: string
}

export type ChatSlices = {
  slices: ChatSlice[]
  /** Lines that look like a card's box and are none. */
  malformed: string[]
}

const SLICE = /^#{2,3} Slice (\d+): (.+)$/
const CARD = /^- \[( |x|X)\] (T\d+)\b/
const BOXISH = /^\s*[-*]\s*\[[^\]]*\]\s*T\d+/
/** A line that opens with a label of its own (`**Verify:**`). */
const LABEL = /^\s*(?:[-*] )?\*\*[^*:]+:\*\*/
const VALIDATION = /^\*\*Validation:\*\*\s*/

/** What a card says under a label (`**Files:** …`), with what is nested below it; empty without it. */
export function labelled(card: Pick<ChatCard, "text">, label: string): string {
  const after = card.text.split(new RegExp(`\\*\\*${label}:\\*\\*`, "i"))[1] ?? ""
  const lines = after.split("\n")
  const next = lines.findIndex((line, at) => at > 0 && LABEL.test(line))
  return (next === -1 ? lines : lines.slice(0, next)).join("\n").trim()
}

/** The commands a card is done with: its `verify:` lines. */
export const cardCommands = (card: Pick<ChatCard, "text">): string[] =>
  [...card.text.matchAll(/\bverify:(.*)/gi)].flatMap(([, commands = ""]) => backticked(commands))

/** The commands of a slice's Validation line: the part before `manual:`. */
export const sliceCommands = ({ validation }: Pick<ChatSlice, "validation">): string[] =>
  backticked(validation.split(/manual:/i)[0] ?? "")

/** What the next lines belong to. */
type Open = "card" | "validation" | null

/** A line that starts something of its own; undefined for one that goes on with what is open. */
function startLine(found: ChatSlices, slice: ChatSlice, line: string): Open | undefined {
  const box = CARD.exec(line)
  if (box !== null) {
    slice.cards.push({ id: box[2] ?? "", checked: box[1] !== " ", text: line })
    return "card"
  }
  if (VALIDATION.test(line)) {
    slice.validation = line.replace(VALIDATION, "")
    return "validation"
  }
  if (!BOXISH.test(line)) return undefined
  found.malformed.push(line.trim())
  return null
}

/** A line of the card or the Validation above it, or one of neither. */
function goOn(slice: ChatSlice, line: string, open: Open, fenced: boolean): Open {
  const card = slice.cards.at(-1)
  if (open === "card" && card !== undefined && (fenced || line === "" || /^\s/.test(line))) {
    card.text = `${card.text}\n${line}`
    return open
  }
  if (open !== "validation" || line === "") return null
  slice.validation = `${slice.validation} ${line.trim()}`
  return open
}

export function parseChatSlices(markdown: string): ChatSlices {
  const found: ChatSlices = { slices: [], malformed: [] }
  const fenced = fencedLines(markdown)
  let open: Open = null
  for (const [index, raw] of markdown.split(/\r?\n/).entries()) {
    const line = raw.trimEnd()
    const inside = fenced.has(index + 1)
    const heading = inside ? null : SLICE.exec(line)
    if (heading !== null) {
      const slice = { n: Number(heading[1]), title: heading[2] ?? "", cards: [], validation: "" }
      found.slices.push(slice)
      open = null
      continue
    }
    const slice = found.slices.at(-1)
    if (slice === undefined) continue
    const started = inside ? undefined : startLine(found, slice, line)
    open = started === undefined ? goOn(slice, line, open, inside) : started
  }
  for (const { cards } of found.slices) for (const card of cards) card.text = card.text.trimEnd()
  return found
}
