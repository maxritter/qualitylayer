import { RotateCcw, X } from "lucide-react"
import { Fragment, useState } from "react"
import type { BoardAction, BoardState, ProjectBoard } from "../../core/board/types.ts"
import type { Route } from "../hooks-route.ts"
import { PageNoMatch } from "../kit/PageHead.tsx"
import { useProjectLooks } from "../sidebar/look-context.tsx"
import { projectFacts } from "../sidebar/project-model.ts"
import { BoardButton, LANES } from "./BoardParts.tsx"
import { CardTile } from "./CardTile.tsx"
import { ArchivedLane, type LaneDrag, OverviewLane } from "./OverviewLane.tsx"
import { dropAction, type Entry, entries } from "./overview-model.ts"
import {
  type BoardMachine,
  blocked,
  cardReach,
  crossMachineWaiting,
  directTarget,
  openTarget,
} from "./presentation.ts"
import type { BoardFilterState } from "./use-board-filters.ts"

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
  open,
  go,
  onDrag,
  onDragEnd,
}: {
  entry: Entry
  facts?: ReturnType<typeof projectFacts>
  machines?: BoardMachine[]
  showDropLine: boolean
  dragging: boolean
  open: () => void
  go: (route: Route) => void
  onDrag: () => void
  onDragEnd: () => void
}) {
  const { card, owner } = entry
  const { board } = owner
  // The same reach marks the card and decides its click, so both agree while machines load.
  const { machineLabel, machineOffline, agentMissing } = cardReach(card, board, machines)
  const queue = board.cards.filter(({ state }) => state === "scheduled")
  const rank = queue.findIndex(({ id }) => id === card.id) + 1
  return (
    <>
      {showDropLine && <div className="bb-drop-line" aria-hidden="true" />}
      <CardTile
        project={facts}
        card={card}
        blocked={blocked(board, card.dependsOn)}
        waitingToLand={crossMachineWaiting(board, card)?.id}
        paused={board.paused}
        agentMissing={agentMissing || undefined}
        machineLabel={machineLabel}
        machineOffline={machineOffline}
        dragging={dragging}
        rank={card.state === "scheduled" ? rank : undefined}
        onOpen={() => {
          // As in the card's dialog, a remote task on an unknown (removed) machine is unreachable.
          const target = directTarget(card, !!card.remote && machineOffline)
          if (target) openTarget(target, go)
          else open()
        }}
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
  // A card names its project only when the Board shows several: the sidebar's tile and label.
  const looks = useProjectLooks()
  const named = owners.length > 1 ? owners : []
  const facts = new Map(
    named.map(({ project, name }) => [
      project,
      projectFacts({ id: project, name: name || project }, looks),
    ]),
  )
  const query = search.trim()
  const filtered = !!query || filter !== "all"
  const noMatches = filtered && count === 0
  const { drag, start, end } = useLaneDrag(busy, async (dragged, lane, anchor) => {
    const shown = dragged.card.state === "scheduled" ? scheduled : (lanes[0] ?? [])
    const action = dropAction(dragged, lane, shown, anchor, across)
    if (!action) return
    if (across) await mutate(action, dragged.owner.project)
    else await mutate(action)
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
        open={() => (across ? open(entry.card.id, entry.owner.project) : open(entry.card.id))}
        go={go}
        onDrag={() => start(entry)}
        onDragEnd={end}
      />
    </Fragment>
  )
  if (noMatches) return <NoMatches query={query} filter={filter} controls={controls} />
  if (filter === "archived") return <ArchivedLane cards={archived} tile={tile} />
  return (
    <div className="bb-columns">
      {LANES.map(([title], index) => (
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
          tile={tile}
        />
      ))}
    </div>
  )
}
