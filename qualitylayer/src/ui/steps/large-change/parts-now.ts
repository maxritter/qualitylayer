// The parts of a large change on the page of its own task: the cards the Board keeps, and in one line how far
// they are or which one waits for the person.

import {
  asksPerson,
  counts,
  heldUp,
  repositoryName,
  shippedOf,
  unmet,
} from "../../../core/board/search.ts"
import type { BoardCard, BoardState } from "../../../core/board/types.ts"
import { STOPPED_LABEL } from "../../../core/run/contracts.ts"
import type { TaskDetail } from "../../api.ts"
import { useBoard } from "../../board/api.ts"
import { partsOf, pullMove } from "../../board/large-change.ts"
import { waitingMove } from "../../board/presentation.ts"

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

/** An approved part no commit holds yet, while another one waits for it: nothing goes on before its pull request. */
function partThatHolds({ board, cards }: LargeChange) {
  for (const part of cards) {
    const [next] = heldUp(cards, part)
    if (!next) continue
    const committed = board.cards.map((card) =>
      card.id === part.id ? { ...card, change: undefined } : card,
    )
    const starts = unmet({ ...board, cards: committed }, next).length === 0
    const why = starts
      ? `Create its pull request, then ${next.title} starts.`
      : `Create its pull request. ${next.title} waits for it.`
    return { part, headline: `${part.title} is approved`, why, move: "Create pull request" }
  }
  return null
}

/** The first part that waits for the person, with what it wants of them. */
export function partThatAsks(whole: LargeChange) {
  const { cards } = whole
  const at = cards.findIndex(
    (part) => counts(part) && asksPerson(cards, part) && heldUp(cards, part).length === 0,
  )
  const part = cards[at]
  if (!part) return partThatHolds(whole)
  const wants = part.state === "failed" ? "could not start" : ASKS[part.status ?? ""]
  const pull = pullMove(whole, part)
  return {
    part,
    headline: `Part ${at + 1} ${wants ?? "needs you"}`,
    why: pull?.words ?? shippedCount(whole).words,
    move: pull?.move ?? waitingMove(part).move,
  }
}

const inUse = ({ state, landed, change }: BoardCard) =>
  state === "shipped" && (landed === true || change === "none")

/** `all`: every part is where people use it, merged or with nothing to merge. */
export function shippedCount({ cards }: LargeChange) {
  const { shipped, of } = shippedOf(cards)
  return { words: `${shipped} of ${of} shipped`, all: cards.filter(counts).every(inUse) }
}
