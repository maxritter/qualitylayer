import type { BoardCard, BoardState } from "./types.ts"

/** Who changes the Board; `task`: the open task its agent session works on. */
export type Actor = { name: string; task?: string }

/** An idea an agent adds while it works on a task says which agent, and which card it came from. */
export function markOrigin(board: BoardState, card: BoardCard, { name, task }: Actor) {
  if (!task) return
  card.addedBy = name
  const from = board.cards.find((other) => other.task === task)
  if (from) card.addedFrom = from.id
}
