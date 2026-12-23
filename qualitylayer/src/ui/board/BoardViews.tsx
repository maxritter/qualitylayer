import {
  ArrowLeft,
  Clock3,
  Layers,
  Paperclip,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Settings2,
} from "lucide-react"
import { recentFirst } from "../../core/board/order.ts"
import type { BoardAction, BoardReport, BoardState } from "../../core/board/types.ts"
import type { Route } from "../hooks-route.ts"
import { BoardLine } from "./BoardLists.tsx"
import { BoardButton } from "./BoardParts.tsx"
import { agentName, agentTrouble, type BoardMachine, cardStatus } from "./presentation.ts"

/** The feedback picked in the Inbox, and the ideas it can go to. */
export function GroupingView({
  board,
  reports,
  back,
  newIdea,
  open,
}: {
  board: BoardState
  reports: BoardReport[]
  back: () => void
  newIdea: () => void
  open: (id: string) => void
}) {
  return (
    <section aria-label="Add to idea">
      <div className="bb-box">
        <div className="bb-row">
          <h2>Selected feedback</h2>
          <BoardButton className="bb-push" quiet icon={ArrowLeft} onClick={back}>
            Back to Inbox
          </BoardButton>
        </div>
        {reports.map((report) => (
          <p key={report.id}>{report.text}</p>
        ))}
        <BoardButton icon={Plus} disabled={!reports.length} onClick={newIdea}>
          New idea
        </BoardButton>
        {board.cards
          .filter(({ state }) => state === "idea" || state === "scheduled")
          .map((item) => (
            <BoardLine
              icon={Paperclip}
              key={item.id}
              title={`${item.id} · ${item.title}`}
              note="Link selected feedback"
              onClick={() => open(item.id)}
            />
          ))}
      </div>
    </section>
  )
}

export function ActivityView({ board, open }: { board: BoardState; open: (id: string) => void }) {
  return (
    <section aria-label="Activity">
      {board.activity.length === 0 && <p className="bb-empty">No activity yet.</p>}
      {board.activity.map(({ actor, text, at, card }, index) => {
        const date = new Date(at).toLocaleString()
        return (
          <BoardLine
            // biome-ignore lint/suspicious/noArrayIndexKey: Events may share timestamps and text.
            key={`${at}-${index}`}
            icon={Clock3}
            title={text}
            note={`${agentName(actor)} · ${date}`}
            onClick={
              card && board.cards.some((item) => item.id === card) ? () => open(card) : undefined
            }
          />
        )
      })}
    </section>
  )
}

export function HistoryView({ board, open }: { board: BoardState; open: (id: string) => void }) {
  return (
    <section aria-label="History">
      {(["shipped", "archived"] as const).map((state) => {
        const entries = board.cards.filter((item) => item.state === state).sort(recentFirst)
        return (
          <div className="bb-box" key={state}>
            <h2>{state === "shipped" ? "Shipments" : "Archived ideas"}</h2>
            {entries.map((item) => (
              <BoardLine
                key={item.id}
                icon={Layers}
                title={`${item.id} · ${item.title}`}
                note={cardStatus(item)}
                onClick={() => open(item.id)}
              />
            ))}
            {!entries.length && (
              <p className="bb-empty">
                {state === "shipped" ? "No shipments yet." : "No archived ideas."}
              </p>
            )}
          </div>
        )
      })}
    </section>
  )
}

type ControlsInput = {
  machines: BoardMachine[] | undefined
  busy: boolean
  refresh: () => void
  go: (route: Route) => void
}

/** The tools row while an agent cannot run: what is wrong, and Setup or another read to fix it. */
export function troubleControls(owners: { board: BoardState }[], input: ControlsInput) {
  const { machines, busy, refresh, go } = input
  const trouble = agentTrouble(owners, machines)
  if (!trouble) return undefined
  return {
    status: (
      <small className="bb-attention" role="status" title={trouble.title}>
        {trouble.text}
      </small>
    ),
    action: (
      <BoardButton
        icon={trouble.inSetup ? Settings2 : RotateCcw}
        disabled={busy}
        onClick={() => (trouble.inSetup ? go({ view: "setup" }) : refresh())}
      >
        {trouble.action}
      </BoardButton>
    ),
  }
}

/** The tools row's stop line and its one action. Lane counts and "Up next · N" say what runs and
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
        icon={paused ? Play : Pause}
        disabled={busy}
        onClick={() => void mutate({ op: paused ? "resume" : "pause" })}
      >
        {paused ? "Resume starts" : "Pause new starts"}
      </BoardButton>
    ),
  }
}
