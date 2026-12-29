// @ts-nocheck: typed by Claude Code's own declarations; `claude plugin validate` and `claude plugin test` check it.
import type { Snapshot } from '../types'
import type { BandLine } from './band-line'
import { stageLabel } from './band-model'
import type { UseWords } from './session-use'
import { cellsOf, clip, oneLine, type Palette } from './palette'

export type BandArgs = {
  ui: any
  palette: Palette
  line: BandLine
  snap: Snapshot
  width: number
  isWorking: boolean
  /** This session's model and context use, the quietest part: it gives way first. */
  use?: UseWords | null
}

/** A title this long still says which task it is. */
const TITLE_CELLS = 20
/** What agents do says something from this length on; with less room the title goes. */
const DOING_CELLS = 24

/** What the band says, its parts cut to the width: a request goes before the title, the agents' words do not. */
export const computeBandLayout = ({ snap, line, width, use = null }: BandArgs, controlWidth: number) => {
  const step = `○ ${stageLabel(snap)}`
  const task = oneLine(snap.task.title)
  const prefix = 3 + cellsOf(step)
  const leastTitle = 3 + Math.min(TITLE_CELLS, cellsOf(task))
  const room = Math.max(0, width - prefix - controlWidth - 4)
  const keepsTitle = line.turn === 'agents' && room - leastTitle >= DOING_CELLS
  const message = clip(line.text, keepsTitle ? room - leastTitle : room)
  const right = controlWidth + (message ? cellsOf(message) + 2 : 0)
  const useSize = use ? cellsOf(use.text) + 2 : 0
  const showsUse = useSize > 0 && prefix + leastTitle + right + useSize + 2 <= width
  const rightSize = right + (showsUse ? useSize : 0)
  const titleRoom = width - rightSize - 2 - prefix - 3
  const title = titleRoom >= Math.min(4, cellsOf(task)) ? clip(task, titleRoom) : ''
  const left = prefix + (title ? 3 + cellsOf(title) : 0)
  return { step, title, message, gap: Math.max(1, width - left - rightSize), use: showsUse ? use : null }
}
