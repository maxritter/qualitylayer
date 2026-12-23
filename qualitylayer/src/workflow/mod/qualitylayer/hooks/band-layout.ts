// @ts-nocheck: typed by Claude Code's own declarations; `claude plugin validate` and `claude plugin test` check it.
import type { Snapshot } from '../types'
import type { BandLine } from './band-line'
import { stageLabel } from './band-model'
import type { UseWords } from './session-use'
import { barWidth, cellsOf, clip, oneLine, type Palette, type Turn } from './palette'

export type BandArgs = {
  ui: any
  palette: Palette
  line: BandLine
  snap: Snapshot | null
  width: number
  cue: boolean
  isWorking: boolean
  failed?: boolean
  /** This session's model and context use, the quietest part: it gives way first. */
  use?: UseWords | null
}

export const isBarShown = (snap: Snapshot | null, turn: Turn, count: { done: number; total: number }): boolean => {
  if (snap?.task.stage !== 'implement' || turn !== 'agents') return false
  return Number.isFinite(count.total) && count.total > 0 && Number.isFinite(count.done)
}

const prepareBandPieces = (
  args: BandArgs,
  meta: { bar: boolean; narrow: boolean; controlWidth: number },
) => {
  const { snap, line, width } = args
  const step = snap === null ? `○ ${line.text}` : `○ ${stageLabel(snap)}`
  let message = snap === null ? '' : oneLine(line.text)
  let place = ''
  let extras = line.extras.filter(Boolean).map(oneLine)
  if (meta.bar) {
    const [slice, ...rest] = message.split(' · ')
    place = meta.narrow ? slice.replace(/^(\d+) of (\d+) slices$/, '$1/$2 slices') : slice
    extras = [...rest, ...extras]
    message = ''
  }
  const separator = meta.narrow && meta.bar ? ' ' : ' · '
  const prefixWidth = 2 + (step ? 1 + cellsOf(step) : 0)
  message = clip(message, Math.max(0, width - prefixWidth - meta.controlWidth - 4))
  return { step, title: snap === null ? '' : oneLine(snap.task.title), place, separator, extras, message, prefixWidth }
}

const trimBandPieces = (
  snap: Snapshot | null,
  width: number,
  pieces: ReturnType<typeof prepareBandPieces>,
  rightSize: number,
) => {
  let { title, extras } = pieces
  const placeWidth = pieces.place ? cellsOf(pieces.separator) + cellsOf(pieces.place) : 0
  const leftSize = () =>
    pieces.prefixWidth + (title ? 3 + cellsOf(title) : 0) + placeWidth + extras.reduce((sum, part) => sum + 3 + cellsOf(part), 0)
  if (snap === null && extras.length > 0) {
    extras = [clip(extras.join(', '), Math.max(0, width - pieces.prefixWidth - rightSize - 5))].filter(Boolean)
  }
  while (extras.length && leftSize() + rightSize + 2 > width) extras.pop()
  if (leftSize() + rightSize + 2 > width) {
    const room = width - rightSize - 2 - pieces.prefixWidth - placeWidth - 3
    title = room >= 4 ? clip(title, room) : ''
  }
  return { ...pieces, title, extras, gap: Math.max(1, width - leftSize() - rightSize) }
}

/** The task's part of the line with a title that still says which task it is. */
const TITLE_CELLS = 20
const leastSize = (pieces: ReturnType<typeof prepareBandPieces>): number =>
  pieces.prefixWidth +
  (pieces.title ? 3 + Math.min(TITLE_CELLS, cellsOf(pieces.title)) : 0) +
  (pieces.place ? cellsOf(pieces.separator) + cellsOf(pieces.place) : 0) +
  pieces.extras.reduce((sum, part) => sum + 3 + cellsOf(part), 0)

export const computeBandLayout = (
  args: BandArgs,
  meta: { bar: boolean; barCells: number; controlWidth: number; count: { done: number; total: number } },
) => {
  const narrow = args.width <= 55
  const barSize = meta.bar ? barWidth(meta.count.done, meta.count.total, meta.barCells) + 6 + 2 : 0
  const pieces = prepareBandPieces(args, { bar: meta.bar, narrow, controlWidth: meta.controlWidth })
  const taskSize = meta.controlWidth + (meta.bar ? barSize + 2 : 0) + (pieces.message ? cellsOf(pieces.message) + 2 : 0)
  const useSize = args.use ? cellsOf(args.use.text) + 2 : 0
  const hasRoom = useSize > 0 && leastSize(pieces) + taskSize + useSize + 2 <= args.width
  return {
    ...trimBandPieces(args.snap, args.width, pieces, taskSize + (hasRoom ? useSize : 0)),
    use: hasRoom ? args.use : null,
  }
}
