import { AGENT_NAMES, isNativeAgent } from "../agents/ids.ts"
import type { BoardCard, BoardState } from "./types.ts"

export const agentName = (agent: string) => (isNativeAgent(agent) ? AGENT_NAMES[agent] : agent)

export function dependency(board: BoardState, id?: string) {
  return id ? board.cards.find((card) => card.id === id) : undefined
}

export function cardMachine(card: Pick<BoardCard, "machine" | "remote">): string | undefined {
  return card.remote?.machine ?? card.machine
}

/** True when `card` depends on a shipped task on a different machine that has not landed/merged yet. */
export function crossMachineWaiting(board: BoardState, card: BoardCard): BoardCard | undefined {
  if (!card.dependsOn) return undefined
  const parent = dependency(board, card.dependsOn)
  if (parent?.state !== "shipped") return undefined
  if ((cardMachine(parent) ?? "local") === (cardMachine(card) ?? "local")) return undefined
  if (parent.landed === true || parent.remote?.landed === true) return undefined
  return parent
}

/** Two labels are the same whatever their case. */
export const hasLabel = ({ label }: Pick<BoardCard, "label">, wanted: string) =>
  label?.toLowerCase() === wanted.trim().toLowerCase()

export function blocked(board: BoardState, id?: string) {
  return id !== undefined && dependency(board, id)?.state !== "shipped"
}

/** The card each idea or queued start waits for, by its own ID. */
export function waitingFor(board: BoardState): Map<string, string> {
  const waits = new Map<string, string>()
  for (const card of board.cards) {
    if (!card.dependsOn || (card.state !== "idea" && card.state !== "scheduled")) continue
    if (blocked(board, card.dependsOn) || crossMachineWaiting(board, card))
      waits.set(card.id, card.dependsOn)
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
        return blocked(board, card.dependsOn) || Boolean(crossMachineWaiting(board, card))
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
