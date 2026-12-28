// The comments a person leaves on a page while they edit it. They stay beside their places until Done
// takes them to the page's agent together with the edits, so nothing goes out half said.

import type { ArtifactRect } from "../../../core/artifact/format.ts"
import { changesMessage, type PageChange } from "../../../core/artifact/page-changes.ts"
import type {
  ArtifactMark,
  ArtifactPinOverlay,
  ArtifactPlace,
  LocatedPlace,
} from "../ArtifactPageFrame.tsx"

export type NoteWords = {
  text: string
  files: readonly File[]
  /** The change is asked for as a variation beside the page. */
  variation: boolean
}
export type EditNote = NoteWords & { id: string; places: readonly ArtifactMark[] }

/** What Done does with the comments: they go at once, wait for the decision, or nobody would hear. */
export type EditSends = "now" | "decision" | "nobody"

/** While a page is edited, the row above it says how: words only change where the page can be rewritten. */
export const editHint = ({ commentsOnly }: { commentsOnly: boolean }): string =>
  commentsOnly
    ? "Click anything to say what should change"
    : "Click a text to rewrite it, or anything to say what should change"

/** Said with the words, so the agent and the conversation both show what was asked for. */
export const AS_VARIATION = "Make this a variation beside the page. Leave the page as it is."

/** The words as the agent gets them. */
export const saidWith = ({ text, variation }: Pick<NoteWords, "text" | "variation">): string =>
  variation ? `${text.trim()}\n\n${AS_VARIATION}` : text.trim()

/** The comments with this one in its place, or at the end when it is new. */
export function withNote(notes: readonly EditNote[], note: EditNote): EditNote[] {
  const known = notes.some(({ id }) => id === note.id)
  return known ? notes.map((each) => (each.id === note.id ? note : each)) : [...notes, note]
}

const placeKey = (note: EditNote, at: number) => `note:${note.id}:${at}`

/** The places of the comments, for the page to find again after the text around them moved. */
export const notePlaces = (notes: readonly EditNote[]): ArtifactPlace[] =>
  notes.flatMap((note) =>
    note.places.map((mark, at) => ({
      key: placeKey(note, at),
      y: mark.y,
      quote: mark.quote,
      ...(mark.section === undefined ? {} : { section: mark.section }),
      ...(mark.target === undefined ? {} : { target: mark.target }),
    })),
  )

const drawnAt = ({ x, y, width = 0, height = 0 }: ArtifactMark): ArtifactRect => ({
  x,
  y,
  width,
  height,
})

/** Where a comment's place stands now: on its element where the page finds it, else where it was made. */
function standsAt(note: EditNote, at: number, located: readonly LocatedPlace[]): ArtifactRect {
  const mark = note.places[at] as ArtifactMark
  const found = located.find(({ key }) => key === placeKey(note, at))
  if (mark.mark !== "element" || found?.how !== "element") return drawnAt(mark)
  return found.box
}

/** One number for each comment, on every place it is about. */
export const notePins = (
  notes: readonly EditNote[],
  located: readonly LocatedPlace[],
): ArtifactPinOverlay[] =>
  notes.flatMap((note, num) =>
    note.places.map((_, at) => ({
      num: num + 1,
      kind: "pending" as const,
      ...standsAt(note, at, located),
    })),
  )

const SAME = 3
const isSame = (a: ArtifactRect, b: ArtifactRect) =>
  (["x", "y", "width", "height"] as const).every((side) => Math.abs(a[side] - b[side]) <= SAME)

/** The comment that already stands on this part of the page. */
export const noteAt = (
  notes: readonly EditNote[],
  located: readonly LocatedPlace[],
  box: ArtifactRect,
): EditNote | undefined =>
  notes.find((note) => note.places.some((_, at) => isSame(standsAt(note, at, located), box)))

export const boxOfMark = drawnAt

const some = (n: number, word: string) => (n > 0 ? [`${n} ${word}${n === 1 ? "" : "s"}`] : [])

/** "1 edit · 2 comments"; empty while there is nothing. */
export const editCount = (edits: number, comments: number): string =>
  [...some(edits, "edit"), ...some(comments, "comment")].join(" · ")

export type Finish = { label: "Done" | "Done and send"; title: string; note: string | null }

/** What the finish button says, and what the bar says beside it while comments wait. */
export function finishWords(edits: number, comments: number, sends: EditSends): Finish {
  if (edits + comments === 0) return { label: "Done", title: "Stop editing", note: null }
  if (sends === "now")
    return { label: "Done and send", title: "Keep the edits and tell the agent", note: null }
  const waits = sends === "decision"
  return {
    label: "Done",
    title: waits ? "Keep the edits; comments go with your decision" : "Keep the edits",
    note: waits && comments > 0 ? "Comments go with your decision" : null,
  }
}

const placeOf = (mark: ArtifactMark) => mark.path?.join(" › ") || mark.section || "On the page"

const noteLine = (note: EditNote, at: number) =>
  `${at + 1}. ${note.places.map(placeOf).join(", ")}\n   ${saidWith(note).replaceAll("\n", "\n   ")}`

const noteLines = (notes: readonly EditNote[]) =>
  notes.map((note, at) => noteLine(note, at)).join("\n")

/** One message for all of it. A single comment is said the way it was written. */
export function editMessage(
  notes: readonly EditNote[],
  changes: readonly PageChange[],
  file: string,
): string {
  const [first] = notes
  const said = notes.length === 1 && first ? saidWith(first) : noteLines(notes)
  if (changes.length === 0) return notes.length > 1 ? `My comments on ${file}:\n\n${said}` : said
  const edits = changesMessage(changes, { file })
  if (notes.length === 0) return edits
  return `${edits}\n\n${notes.length === 1 ? "And please change this" : "And my comments"}:\n\n${noteLines(notes)}`
}
