import { RotateCcw, X } from "lucide-react"
import { Fragment, useState } from "react"
import type { BoardAction, BoardCard, BoardState, ProjectBoard } from "../../core/board/types.ts"
import type { Route } from "../hooks-route.ts"
import { PageNoMatch } from "../kit/PageHead.tsx"
import { useProjectLooks } from "../sidebar/look-context.tsx"
import { projectFacts } from "../sidebar/project-model.ts"
import { BoardButton, LANES } from "./BoardParts.tsx"
import { CardTile } from "./CardTile.tsx"
import { partsOf } from "./large-change.ts"
import { type LaneDrag, OverviewLane } from "./OverviewLane.tsx"
import { cardMove, dropAction, type Entry, entries } from "./overview-model.ts"
import { type BoardMachine, cardReach, cardWait } from "./presentation.ts"
import { ArchivedLane, ShippedLane } from "./SettledLanes.tsx"
import { directTarget, openTarget } from "./task-target.ts"
import type { BoardFilterState } from "./use-board-filters.ts"

/** Writes what a card's button or a drop asks for to the card's own project; null asks for nothing. */
type Write = (owner: ProjectBoard, action: BoardAction | null) => Promise<void>

/** The header's search and filter, for the way out when nothing matches them. */
type Controls = Pick<BoardFilterState, "setSearch" | "setFilter"> & {
  field?: BoardFilterState["field"]
}

type OverviewProps = {
  board?: BoardState
  groups?: ProjectBoard[]
  search: string
  filter: string
  add: () => void
  open: (id: string, project?: string) => void
  /** Opens a card's task: a card waiting for the person or running goes straight there. */
  go: (route: Route) => void
  mutate: (action: BoardAction, project?: string) => Promise<boolean>
  busy: boolean
  machines?: BoardMachine[]
  controls?: Controls
}

function NoMatches({
  query,
  filter,
  controls,
}: {
  query: string
  filter: string
  controls?: Controls
}) {
  return (
    <PageNoMatch
      title={
        query
          ? `No cards match “${query}”`
          : filter === "archived"
            ? "No archived ideas"
            : "No cards match these filters"
      }
    >
      {controls && (
        <>
          {query && (
            <BoardButton
              icon={X}
              onClick={() => {
                controls.setSearch("")
                controls.field?.current?.focus()
              }}
            >
              Clear search
            </BoardButton>
          )}
          {filter !== "all" && (
            <BoardButton
              icon={RotateCcw}
              onClick={() => {
                controls.setSearch("")
                controls.setFilter("all")
                controls.field?.current?.focus()
              }}
            >
              Reset filters
            </BoardButton>
          )}
        </>
      )}
    </PageNoMatch>
  )
}

function EntryTile({
  entry,
  facts,
  machines,
  showDropLine,
  dragging,
  busy,
  open,
  go,
  write,
  onDrag,
  onDragEnd,
}: {
  entry: Entry
  facts?: ReturnType<typeof projectFacts>
  machines?: BoardMachine[]
  showDropLine: boolean
  dragging: boolean
  busy: boolean
  open: (id: string) => void
  go: (route: Route) => void
  write: Write
  onDrag: () => void
  onDragEnd: () => void
}) {
  const { card, owner } = entry
  const { board } = owner
  // The same reach marks the card and decides its click, so both agree while machines load.
  const { machineLabel, machineOffline, agentMissing } = cardReach(card, board, machines)
  const queue = board.cards.filter(({ state }) => state === "scheduled")
  const rank = queue.findIndex(({ id }) => id === card.id) + 1
  const asks = card.question !== undefined && card.question.answer === undefined
  // The card it may repeat, while it can still take what this one holds.
  const kept = board.cards.find(
    (other) => other.id === card.overlaps && !other.task && other.state !== "archived",
  )
  // A card that still asks something offers no Start beside its question.
  const move = asks || kept ? undefined : cardMove(entry, machineOffline)
  const change = (action: { op: string; answer?: string }) =>
    void write(owner, { id: card.id, revision: board.revision, ...action })
  const parts = partsOf(board, card.id)
  const openCard = (one: BoardCard, offline: boolean) => {
    // As in the card's dialog, a remote task on an unknown (removed) machine is unreachable.
    const target = directTarget(one, !!one.remote && offline)
    if (target) openTarget(target, go)
    else open(one.id)
  }
  const openPart = (part: BoardCard) =>
    openCard(part, cardReach(part, board, machines).machineOffline)
  return (
    <>
      {showDropLine && <div className="bb-drop-line" aria-hidden="true" />}
      <CardTile
        project={facts}
        card={card}
        waiting={cardWait(board, card)}
        paused={board.paused}
        agentMissing={agentMissing || undefined}
        machineLabel={machineLabel}
        machineOffline={machineOffline}
        dragging={dragging}
        rank={card.state === "scheduled" ? rank : undefined}
        answer={busy ? undefined : (answer) => change({ op: "answer", answer })}
        merge={kept && !busy ? () => change({ op: "merge" }) : undefined}
        move={
          move && {
            title: move.title,
            disabled: busy,
            run: () => void write(owner, move.action),
          }
        }
        parts={parts.length > 0 ? { board, cards: parts, open: openPart } : undefined}
        // A large change opens on its parts, unless it asks for something itself.
        onOpen={() =>
          parts.length > 0 && card.state === "active"
            ? open(card.id)
            : openCard(card, machineOffline)
        }
        onDrag={onDrag}
        onDragEnd={onDragEnd}
      />
    </>
  )
}

/** The card being dragged and where the pointer is; `move` writes what a drop asks for. */
function useLaneDrag(
  busy: boolean,
  move: (dragged: Entry, lane: number, anchor?: string) => Promise<void>,
) {
  const [entry, setDragged] = useState<Entry>()
  const [over, setOver] = useState<number>()
  const [overCard, setOverCard] = useState<string>()
  const point = (lane?: number, card?: string) => {
    setOver(lane)
    setOverCard(card)
  }
  const end = () => {
    setDragged(undefined)
    point()
  }
  const drag: LaneDrag = {
    entry,
    over,
    overCard,
    enter: point,
    leave: () => point(),
    drop: (lane, anchor) => {
      end()
      if (entry && !busy) void move(entry, lane, anchor)
    },
  }
  return { drag, start: setDragged, end }
}

/** A card names its project only when the Board shows several: the sidebar's tile and label. */
function useCardProjects(owners: ProjectBoard[]) {
  const looks = useProjectLooks()
  const named = owners.length > 1 ? owners : []
  return new Map(
    named.map(({ project, name }) => [
      project,
      projectFacts({ id: project, name: name || project }, looks),
    ]),
  )
}

/** Pausing new starts is one project's own; over all of them there is no switch. */
const startsOf = (board: BoardState | undefined, mutate: OverviewProps["mutate"]) =>
  board && {
    paused: board.paused,
    toggle: () => void mutate({ op: board.paused ? "resume" : "pause" }),
  }

export function Overview({
  groups,
  board,
  search,
  filter,
  add,
  open,
  go,
  mutate,
  busy,
  machines,
  controls,
}: OverviewProps) {
  const owners = groups ?? (board ? [{ board, project: "", name: "" }] : [])
  const across = !!groups
  const { count, scheduled, archived, lanes } = entries(owners, search, filter, across)
  const facts = useCardProjects(owners)
  const query = search.trim()
  const filtered = !!query || filter !== "all"
  const noMatches = filtered && count === 0
  const write: Write = async ({ project }, action) => {
    if (action) await mutate(action, ...(across ? [project] : []))
  }
  const { drag, start, end } = useLaneDrag(busy, async (dragged, lane, anchor) => {
    const shown = dragged.card.state === "scheduled" ? scheduled : (lanes[0] ?? [])
    await write(dragged.owner, dropAction(dragged, lane, shown, anchor, across))
  })
  const isDragged = ({ card, owner }: Entry) =>
    drag.entry?.card.id === card.id && drag.entry.owner.project === owner.project
  const tile = (entry: Entry, showDropLine = false) => (
    <Fragment key={`${entry.owner.project}~${entry.card.id}`}>
      <EntryTile
        entry={entry}
        facts={facts.get(entry.owner.project)}
        machines={machines}
        showDropLine={showDropLine}
        dragging={isDragged(entry)}
        busy={busy}
        open={(id) => (across ? open(id, entry.owner.project) : open(id))}
        go={go}
        write={write}
        onDrag={() => start(entry)}
        onDragEnd={end}
      />
    </Fragment>
  )
  if (noMatches) return <NoMatches query={query} filter={filter} controls={controls} />
  if (filter === "archived") return <ArchivedLane cards={archived} tile={tile} />
  return (
    <div className="bb-columns">
      {LANES.slice(0, 3).map(([title], index) => (
        <OverviewLane
          key={title}
          index={index}
          cards={lanes[index] ?? []}
          scheduled={scheduled}
          filtered={filtered}
          across={across}
          busy={busy}
          drag={drag}
          add={add}
          starts={startsOf(board, mutate)}
          tile={tile}
        />
      ))}
      <ShippedLane cards={lanes[3] ?? []} filtered={filtered} tile={tile} />
    </div>
  )
}
