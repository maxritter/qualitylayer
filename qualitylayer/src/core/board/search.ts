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

export function blocked(board: BoardState, id?: string) {
  return id !== undefined && dependency(board, id)?.state !== "shipped"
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
        return card.agent === filter
    }
  })
}
