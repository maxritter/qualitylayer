// What stops new starts and the one move about it, for the Board's header.

import { Pause, Play, RotateCcw, Settings2 } from "lucide-react"
import type { BoardAction, BoardState } from "../../core/board/types.ts"
import type { Route } from "../hooks-route.ts"
import { BoardButton } from "./BoardParts.tsx"
import { agentTrouble, type BoardMachine } from "./presentation.ts"

type ControlsInput = {
  machines: BoardMachine[] | undefined
  busy: boolean
  refresh: () => void
  go: (route: Route) => void
}

/** While an agent cannot run: what is wrong, and Setup or another read to fix it. */
export function troubleControls(owners: { board: BoardState }[], input: ControlsInput) {
  const { machines, busy, refresh, go } = input
  const trouble = agentTrouble(owners, machines)
  if (!trouble) return undefined
  return {
    status: (
      <small className="bb-attention" role="status" title={trouble.title ?? trouble.text}>
        {trouble.text}
      </small>
    ),
    action: (
      <BoardButton
        icon={trouble.inSetup ? Settings2 : RotateCcw}
        label={trouble.action}
        disabled={busy}
        onClick={() => (trouble.inSetup ? go({ view: "setup" }) : refresh())}
      >
        <span className="bb-fold">{trouble.action}</span>
      </BoardButton>
    ),
  }
}

/** The header's stop line and its one action. Lane counts and "Up next · N" say what runs and
 * waits; only a stop is news: paused starts, no agent that can run, or one a card needs that cannot
 * run here or on a paired machine (worded as All projects says it). */
export function startsControls(
  input: ControlsInput & {
    board: BoardState
    mutate: (action: BoardAction) => Promise<boolean>
  },
) {
  const { board, busy, mutate } = input
  const { paused } = board
  const trouble = paused ? undefined : troubleControls([{ board }], input)
  if (trouble) return trouble
  return {
    status: paused && (
      <small className="bb-attention" role="status">
        New starts paused
      </small>
    ),
    action: (
      <BoardButton
        className="icon"
        icon={paused ? Play : Pause}
        label={paused ? "Resume starts" : "Pause new starts"}
        disabled={busy}
        onClick={() => void mutate({ op: paused ? "resume" : "pause" })}
      />
    ),
  }
}
