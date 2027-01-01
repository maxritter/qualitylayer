// Which steps keep their place when their row is short. The one that is read and every one that runs,
// waits or failed always do; finished ones before them give way first, then the ones still to come.

import type { StageTab } from "../model.ts"

/** A stretch of the row: one step by its name (`words` null), or several behind their count. */
export type Piece = { from: number; to: number; words: string | null }

type Step = Pick<StageTab, "tone" | "skipped">

/** The line between two steps, shorter before any of them gives up its name, and the room a counted menu takes. */
export const LINK = { wide: 22, tight: 12 }
const CHIP = 92

const over = ({ tone, skipped }: Step) => tone === "done" || skipped === true
const ahead = (step: Step) => step.tone === "todo" && !over(step)

function wordsOf(run: readonly Step[]): string {
  if (run.every(over)) return `${run.length} done`
  return run.every(ahead) ? `${run.length} more` : `${run.length} stages`
}

function piecesOf(steps: readonly Step[], folded: ReadonlySet<number>): Piece[] {
  const pieces: Piece[] = []
  steps.forEach((_, at) => {
    const last = pieces.at(-1)
    if (folded.has(at) && last !== undefined && last.words !== null) last.to = at
    else pieces.push({ from: at, to: at, words: folded.has(at) ? "" : null })
  })
  return pieces.map((piece) =>
    piece.words === null
      ? piece
      : { ...piece, words: wordsOf(steps.slice(piece.from, piece.to + 1)) },
  )
}

const widthOf = (pieces: readonly Piece[], widths: readonly number[]) =>
  pieces.reduce((sum, { from, words }) => sum + (words === null ? (widths[from] ?? 0) : CHIP), 0) +
  Math.max(0, pieces.length - 1) * LINK.tight

/** One folded step alone is shown by its name again, where that fits. */
function withoutSingles(
  steps: readonly Step[],
  folded: Set<number>,
  widths: readonly number[],
  room: number,
) {
  for (const { from, to, words } of piecesOf(steps, folded)) {
    if (words === null || from !== to) continue
    folded.delete(from)
    if (widthOf(piecesOf(steps, folded), widths) > room) folded.add(from)
  }
  return piecesOf(steps, folded)
}

/** Every step by its name. */
export const wholeRow = (steps: readonly Step[]): Piece[] => piecesOf(steps, new Set())

/** The row's pieces at `room` px; `current` is the place of the step that is read, -1 for none. */
export function foldSteps(
  steps: readonly Step[],
  widths: readonly number[],
  current: number,
  room: number,
): Piece[] {
  const free = steps.map((step, at) => ({ step, at })).filter(({ at }) => at !== current)
  const order = [
    ...free.filter(({ step }) => over(step)),
    ...free.filter(({ step }) => ahead(step)).reverse(),
  ]
  const folded = new Set<number>()
  for (const { at } of order) {
    if (widthOf(piecesOf(steps, folded), widths) <= room) break
    folded.add(at)
  }
  return withoutSingles(steps, folded, widths, room)
}

export const fitsWhole = (widths: readonly number[], room: number, link: number) =>
  widths.reduce((a, b) => a + b, 0) + Math.max(0, widths.length - 1) * link <= room
