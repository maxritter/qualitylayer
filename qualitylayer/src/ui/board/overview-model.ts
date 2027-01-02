import { priorityFirst, recentFirst } from "../../core/board/order.ts"
import type { BoardAction, BoardCard, ProjectBoard } from "../../core/board/types.ts"
import { laneCard, rowOnly } from "./large-change.ts"
import { agentName, cardWait, startTiming, visibleCards } from "./presentation.ts"

export type Entry = { card: BoardCard; owner: ProjectBoard }

export function entries(groups: ProjectBoard[], search: string, filter: string, all: boolean) {
  // A search or filter finds a part itself; else its large change shows it.
  const whole = !search.trim() && filter === "all"
  const visible = groups.flatMap((owner) =>
    visibleCards(owner.board, search, filter)
      .filter((card) => !whole || !rowOnly(owner.board, card))
      .map((card) => ({ card: laneCard(owner.board, card), owner })),
  )
  const shipped = visible
    .filter(({ card }) => card.state === "shipped")
    .sort((a, b) => recentFirst(a.card, b.card))
  const scheduled = visible.filter(({ card }) => card.state === "scheduled")
  const ideas = visible
    .filter(({ card }) => card.state === "idea")
    .sort((a, b) => priorityFirst(a.card, b.card))
  const active = visible.filter(({ card }) => card.state === "active")
  const needs = visible.filter(({ card }) => card.state === "needs-you" || card.state === "failed")
  if (all) {
    active.sort((a, b) => recentFirst(a.card, b.card))
    needs.sort((a, b) => recentFirst(a.card, b.card))
  }
  const archived = visible
    .filter(({ card }) => card.state === "archived")
    .sort((a, b) => recentFirst(a.card, b.card))
  return { count: visible.length, scheduled, archived, lanes: [ideas, active, needs, shipped] }
}

/**
 * True when dropping `id` before `anchor` (at the lane's end without one) leaves the order on screen
 * as it is, so no line is drawn and nothing is written.
 */
export function staysPut(shown: BoardCard[], id: string, anchor?: string) {
  const at = shown.findIndex((card) => card.id === id)
  if (at < 0) return false
  const next = shown[at + 1]
  return anchor === undefined
    ? at === shown.length - 1
    : next?.id === anchor && next.priority === shown[at]?.priority
}

/** What dropping a card on another lane does: an idea on In progress starts, a start on Ideas is cancelled. */
function laneOperation(lane: number, card: BoardCard) {
  if (lane === 1 && card.state === "idea") return "start"
  return lane === 0 && card.state === "scheduled" ? "withdraw" : null
}

/** An idea takes the tier of the card it lands before, or of the last idea at the lane's end. */
function landingTier(drag: BoardCard, others: BoardCard[], shown: BoardCard[], anchor?: string) {
  if (drag.state !== "idea") return undefined
  const target = anchor
    ? others.find(({ id }) => id === anchor)
    : shown.filter(({ id }) => id !== drag.id).at(-1)
  return target && target.priority !== drag.priority ? target.priority : undefined
}

function reorderAction(
  { card: drag, owner }: Entry,
  shown: BoardCard[],
  anchor?: string,
): BoardAction | null {
  // The last card dropped on the lane's end below itself stays where it is, in its own tier.
  if (anchor === undefined && staysPut(shown, drag.id)) return null
  const peers = owner.board.cards.filter(({ state }) => state === drag.state)
  const from = peers.findIndex(({ id }) => id === drag.id)
  // The core removes the dragged card before inserting it, so count positions without it.
  const others = peers.filter(({ id }) => id !== drag.id)
  let index = anchor ? others.findIndex(({ id }) => id === anchor) : others.length
  // Dropping a scheduled card onto an active card above "Up next" moves it to rank #1.
  if (drag.state === "scheduled" && anchor && index < 0) index = 0
  const priority = landingTier(drag, others, shown, anchor)
  if (priority) return { op: "reorder", id: drag.id, index: Math.max(0, index), priority }
  const moves = index >= 0 && index !== from
  return moves && !staysPut(shown, drag.id, anchor) ? { op: "reorder", id: drag.id, index } : null
}

/**
 * The change a drop asks for, or null when it leaves the board as it is. `shown` is the dragged
 * card's own list as on screen (priority tiers first): that order, not the stored one, decides.
 */
export function dropAction(
  dragged: Entry,
  lane: number,
  shown: Entry[],
  anchor: string | undefined,
  acrossProjects: boolean,
): BoardAction | null {
  const { card, owner } = dragged
  const op = laneOperation(lane, card)
  if (op) {
    const revision = acrossProjects || op === "start" ? { revision: owner.board.revision } : {}
    return { op, id: card.id, ...revision }
  }
  if (acrossProjects || anchor === card.id) return null
  const own = shown.filter((entry) => entry.owner.project === owner.project)
  return reorderAction(
    dragged,
    own.map((entry) => entry.card),
    anchor,
  )
}

/**
 * What a card's own button does: an idea starts as if it were dragged to With agents, an archived card
 * comes back. An idea that waits for another card is only started from its page or by a drag.
 */
export function cardMove(entry: Entry, machineOffline: boolean) {
  const { card, owner } = entry
  const { id, task: ref } = card
  const { board } = owner
  if (card.state === "idea" && !cardWait(board, card))
    return { title: dropHint(1, entry), action: dropAction(entry, 1, [], undefined, true) }
  if (card.state !== "archived" || (card.remote && machineOffline)) return undefined
  const { revision } = board
  const action = ref ? { op: "restore-task", id, ref, revision } : { op: "restore", id, revision }
  return { title: ref ? "Restore task" : "Restore idea", action }
}

/** What a lane says while the dragged card may be dropped on it. */
export function dropHint(lane: number, { card, owner }: Entry) {
  const op = laneOperation(lane, card)
  if (op === "withdraw") return "Cancel start"
  if (op === null) return "Reorder"
  return startTiming(owner.board, card.agent, card.dependsOn)
    ? `Schedule ${agentName(card.agent)}`
    : `Start planning with ${agentName(card.agent)}`
}
