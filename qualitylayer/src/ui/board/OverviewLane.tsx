import { Archive, Clock3, Plus } from "lucide-react"
import { Fragment, type ReactNode, useState } from "react"
import type { BoardCard } from "../../core/board/types.ts"
import { LANES } from "./BoardParts.tsx"
import { dropHint, type Entry, staysPut } from "./overview-model.ts"

const TIER_LABELS: Record<BoardCard["priority"], string> = {
  high: "High",
  normal: "Normal",
  low: "Low",
}

/** The drag under way: the card, the lane and card under the pointer, and how a lane changes them. */
export type LaneDrag = {
  entry?: Entry
  over?: number
  overCard?: string
  enter: (lane: number, card?: string) => void
  leave: () => void
  drop: (lane: number, card?: string) => void
}

type LaneProps = {
  index: number
  cards: Entry[]
  scheduled: Entry[]
  filtered: boolean
  /** Several projects share the lanes: a drop starts or cancels, and never reorders. */
  across: boolean
  busy: boolean
  drag: LaneDrag
  add: () => void
  tile: (entry: Entry, showDropLine?: boolean) => ReactNode
}

const cardsOf = (entries: Entry[]) => entries.map(({ card }) => card)

function acceptsDrop({ index, across, busy, drag }: LaneProps) {
  const card = drag.entry?.card
  if (!card || index >= 2 || busy) return false
  return !across || index === (card.state === "idea" ? 1 : 0)
}

/** True while a drop here would reorder this lane's own list, so its line is drawn. */
function reorders(props: LaneProps) {
  const { index, across, drag } = props
  if (across || drag.over !== index || !acceptsDrop(props)) return false
  return drag.entry?.card.state === (index === 0 ? "idea" : "scheduled")
}

function LaneHead({
  index,
  count,
  hint,
  add,
}: Pick<LaneProps, "index" | "add"> & { count: number; hint?: string }) {
  const [title, Icon] = LANES[index] ?? LANES[0]
  return (
    <div className="bb-col-head">
      <h2>
        <Icon size={15} />
        {title}
        <small>{count}</small>
        {index === 0 && (
          <button
            className="bb-lane-action bb-push"
            type="button"
            aria-label="Add idea"
            onClick={add}
          >
            <Plus size={15} />
          </button>
        )}
      </h2>
      {hint && <div className="bb-drop-hint">{hint}</div>}
    </div>
  )
}

function LaneCards({
  lane,
  cards,
  reordering,
}: {
  lane: LaneProps
  /** The lane's cards on screen: Shipped starts with its newest. */
  cards: Entry[]
  reordering: boolean
}) {
  const { index, drag, tile } = lane
  const { overCard } = drag
  const dragged = drag.entry?.card.id ?? ""
  const showTiers = index === 0 && new Set(cards.map(({ card }) => card.priority)).size > 1
  const line = reordering && index === 0 && !staysPut(cardsOf(cards), dragged, overCard)
  return (
    <>
      {cards.map((entry, at) => {
        const { id, priority } = entry.card
        return (
          <Fragment key={`${entry.owner.project}~${id}`}>
            {showTiers && priority !== cards[at - 1]?.card.priority && (
              <div className="bb-tier-sep">{TIER_LABELS[priority]}</div>
            )}
            {tile(entry, line && overCard === id && dragged !== id)}
          </Fragment>
        )
      })}
      {line && !overCard && <div className="bb-drop-line bb-drop-end" aria-hidden="true" />}
    </>
  )
}

/** "Up next" under In progress: a scheduled card dropped above the list lands before its first card. */
function UpNext({ lane, reordering }: { lane: LaneProps; reordering: boolean }) {
  const { scheduled, drag, tile } = lane
  const { overCard } = drag
  if (!scheduled.length) return null
  const above = !!overCard && !scheduled.some(({ card }) => card.id === overCard)
  const target = above ? scheduled[0]?.card.id : overCard
  return (
    <>
      <h3 className="bb-next-label">
        <Clock3 size={15} />
        Up next · {scheduled.length}
      </h3>
      {scheduled.map((entry) => {
        const { id } = entry.card
        return tile(entry, reordering && target === id && drag.entry?.card.id !== id)
      })}
    </>
  )
}

function LaneEmpty({ index, cards, scheduled, filtered }: LaneProps) {
  const queued = index === 1 && scheduled.length > 0
  if (filtered || cards.length || queued) return null
  return <p className="bb-empty">{LANES[index]?.[2]}</p>
}

/** Shipped shows its newest cards until the person asks for all; a filter always shows every match. */
const SHIPPED_SHOWN = 5

/** The archived cards, which stand in no lane: opening one offers to restore or delete it. */
export function ArchivedLane({ cards, tile }: Pick<LaneProps, "cards" | "tile">) {
  return (
    <section aria-label="Archived" className="bb-column bb-archived">
      <div className="bb-col-head">
        <h2>
          <Archive size={15} />
          Archived
          <small>{cards.length}</small>
        </h2>
      </div>
      <div className="bb-archived-cards">{cards.map((entry) => tile(entry))}</div>
    </section>
  )
}

export function OverviewLane(props: LaneProps) {
  const { index, cards, scheduled, filtered, drag, add } = props
  const [all, setAll] = useState(false)
  const folds = index === 3 && !filtered && cards.length > SHIPPED_SHOWN
  const canDrop = acceptsDrop(props)
  const reordering = reorders(props)
  // The card under the pointer; on the lane's (stuck) head, the lane's first card, so a
  // reorder there ranks the card first instead of last.
  const anchorOf = (target: EventTarget) => {
    const element = target as Element
    const card = element.closest("[data-card]")?.getAttribute("data-card")
    if (card) return card
    if (!element.closest(".bb-col-head")) return undefined
    return (index === 1 ? scheduled : cards)[0]?.card.id
  }
  return (
    <section
      aria-label={LANES[index]?.[0]}
      className={`bb-column ${drag.over === index ? "bb-over" : ""}`}
      onDragOver={(event) => {
        if (!canDrop) return
        event.preventDefault()
        event.dataTransfer.dropEffect = "move"
        drag.enter(index, anchorOf(event.target))
      }}
      onDragLeave={(event) => {
        const inside =
          event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
        if (!inside) drag.leave()
      }}
      onDrop={(event) => {
        if (!canDrop) return
        event.preventDefault()
        drag.drop(index, anchorOf(event.target))
      }}
    >
      <LaneHead
        index={index}
        count={cards.length}
        hint={drag.entry && canDrop ? dropHint(index, drag.entry) : undefined}
        add={add}
      />
      <LaneCards
        lane={props}
        cards={folds && !all ? cards.slice(0, SHIPPED_SHOWN) : cards}
        reordering={reordering}
      />
      {index === 1 && <UpNext lane={props} reordering={reordering} />}
      {folds && (
        <button
          type="button"
          className="bb-shipped-more"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "Show fewer" : "Show all"}
        </button>
      )}
      <LaneEmpty {...props} />
    </section>
  )
}
