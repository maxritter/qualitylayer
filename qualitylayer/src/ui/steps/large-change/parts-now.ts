// The parts of a large change on the page of its own task: the cards the Board keeps, and in one line how far
// they are or which one waits for the person.

import { counts } from "../../../core/board/search.ts"
import type { BoardCard, BoardState } from "../../../core/board/types.ts"
import { STOPPED_LABEL } from "../../../core/run/contracts.ts"
import type { TaskDetail } from "../../api.ts"
import { useBoard } from "../../board/api.ts"
import { partsOf, repositoryName, shippedOf } from "../../board/large-change.ts"

export type LargeChange = { board: BoardState; cards: BoardCard[] }

/** The parts of this task's card in the Board's order; null while the Board is read, or where it has none. */
export function usePartsOf(task: TaskDetail, asked: boolean): LargeChange | null {
  const { board } = useBoard(asked ? task.project : "", true)
  const card = board?.cards.find((each) => each.task === task.id)
  if (!board || !card) return null
  const own = [task.project, repositoryName(task.project)]
  const cards = partsOf(board, card.id).map(({ repository, ...part }) =>
    repository === undefined || own.includes(repository) ? part : { ...part, repository },
  )
  return cards.length === 0 ? null : { board, cards }
}

const ASKS: Record<string, string | undefined> = {
  "Answer a question": "has a question for you",
  "Start the build": "is ready to build",
  "Review the Plan": "needs your approval",
  "Review the change": "needs your approval",
  "Continue task": "waits for you to continue it",
  [STOPPED_LABEL]: "stopped",
}

/** The first part that waits for the person, with what it wants of them. */
export function partThatAsks({ cards }: LargeChange) {
  const at = cards.findIndex(
    (part) => counts(part) && (part.state === "needs-you" || part.state === "failed"),
  )
  const part = cards[at]
  if (!part) return null
  const wants = part.state === "failed" ? "could not start" : ASKS[part.status ?? ""]
  return { part, headline: `Part ${at + 1} ${wants ?? "needs you"}` }
}

export function shippedCount({ cards }: LargeChange) {
  const { shipped, of } = shippedOf(cards)
  return { words: `${shipped} of ${of} shipped`, all: shipped === of }
}
