// What stops cards from starting and the one move about it, for the Board's header.

import { RotateCcw, Settings2 } from "lucide-react"
import type { BoardState } from "../../core/board/types.ts"
import type { Route } from "../hooks-route.ts"
import { BoardButton } from "./BoardParts.tsx"
import { agentTrouble, type BoardMachine } from "./presentation.ts"

/** While an agent cannot run: what is wrong, and Setup or another read to fix it. */
export function troubleControls(
  owners: { board: BoardState }[],
  {
    machines,
    busy,
    refresh,
    go,
  }: {
    machines: BoardMachine[] | undefined
    busy: boolean
    refresh: () => void
    go: (route: Route) => void
  },
) {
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
