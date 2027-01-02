import { AGENT_NAMES, isNativeAgent } from "../agents/ids.ts"
import type { BoardCard, BoardState } from "./types.ts"

export const agentName = (agent: string) => (isNativeAgent(agent) ? AGENT_NAMES[agent] : agent)

export function dependency(board: BoardState, id?: string) {
  return id ? board.cards.find((card) => card.id === id) : undefined
}

export function cardMachine(card: Pick<BoardCard, "machine" | "remote">): string | undefined {
  return card.remote?.machine ?? card.machine
}

/** A part of a large change builds in a copy of its own, or another repository. */
const apart = ({ partOf, repository }: BoardCard) => (partOf ?? repository) !== undefined

function landedElsewhere(card: BoardCard, parent: BoardCard) {
  const together = (cardMachine(parent) ?? "local") === (cardMachine(card) ?? "local")
  if (card.task !== undefined || (together && !apart(card))) return true
  return parent.landed === true || parent.remote?.landed === true
}

/** Whether the large change still counts this part: one put away or dropped is over, unless it shipped. */
export const counts = ({ state, dropped }: BoardCard) =>
  state === "shipped" || (state !== "archived" && dropped === undefined)

/** Two labels are the same whatever their case. */
export const hasLabel = ({ label }: Pick<BoardCard, "label">, wanted: string) =>
  label?.toLowerCase() === wanted.trim().toLowerCase()

/** True while one of the cards has not shipped. */
export function blocked(board: BoardState, ids: readonly string[] = []) {
  return ids.some((id) => dependency(board, id)?.state !== "shipped")
}

/** The cards one still waits for: those to ship, else those to merge on its machine. */
export function unmet(board: BoardState, card: BoardCard): string[] {
  return (card.dependsOn ?? []).filter((id) => {
    const parent = dependency(board, id)
    return parent?.state !== "shipped" || !landedElsewhere(card, parent)
  })
}

/** What each idea or queued start waits for, by its own ID. */
export function waitingFor(board: BoardState): Map<string, string> {
  const waits = new Map<string, string>()
  for (const card of board.cards) {
    if (card.state !== "idea" && card.state !== "scheduled") continue
    const ids = unmet(board, card)
    if (ids.length) waits.set(card.id, ids.join(", "))
  }
  return waits
}

const titleWords = (title: string) => new Set(title.toLowerCase().match(/[\p{L}\p{N}]+/gu))

/** The ideas not started yet whose title says nearly the same: three in four words are shared. */
export function similarIdeas(board: BoardState, card: BoardCard): BoardCard[] {
  const words = titleWords(card.title)
  return board.cards.filter((other) => {
    if (other.id === card.id || (other.state !== "idea" && other.state !== "scheduled"))
      return false
    const others = titleWords(other.title)
    const shared = [...words].filter((word) => others.has(word)).length
    return shared > 0 && (2 * shared) / (words.size + others.size) >= 0.75
  })
}

export function matchingCards(
  board: BoardState,
  search: string,
  filter: string,
  includeArchived = false,
) {
  const match = search.trim().toLowerCase()
  return board.cards.filter((card) => {
    if (card.state === "archived" && !includeArchived && filter !== "archived") return false
    const targetMachine = cardMachine(card)
    const text = [
      card.id,
      card.title,
      card.label,
      card.agent,
      agentName(card.agent),
      card.status,
      targetMachine,
      card.remote?.branch ?? card.branch,
      ...card.context.flatMap(({ text, source, ref }) => [text, source, ref]),
    ]
      .join(" ")
      .toLowerCase()
    if (!text.includes(match)) return false
    switch (filter) {
      case "all":
        return true
      case "archived":
        return card.state === "archived"
      case "needs-you":
        return card.state === "needs-you" || card.state === "failed"
      case "blocked":
        return unmet(board, card).length > 0
      case "high":
        return card.priority === "high"
      default:
        if (filter === "machine:local") return targetMachine === undefined
        if (filter.startsWith("machine:")) return targetMachine === filter.slice(8)
        if (filter.startsWith("label:")) return hasLabel(card, filter.slice(6))
        return card.agent === filter
    }
  })
}
