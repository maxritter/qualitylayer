// The parts of a large change as its card shows them: where each stands, and what it waits for.

import { pullOf } from "../../core/board/progress-pull.ts"
import { asksPerson, counts, dependency, fromCommit, unmet } from "../../core/board/search.ts"
import type { BoardCard, BoardState } from "../../core/board/types.ts"
import { PULL_REQUEST_FIRST } from "../shell/landing-words.ts"
import { cardStatus } from "./presentation.ts"

type Cards = Pick<BoardState, "cards">

export const partsOf = (board: Cards, id: string) =>
  board.cards.filter((card) => card.partOf === id && card.state !== "archived")

/** A part is a row of its large change; one that waits for the person stands among their cards as well. */
export function rowOnly(board: Cards, card: BoardCard) {
  const whole = board.cards.find(({ id }) => id === card.partOf)
  return whole !== undefined && whole.state !== "archived" && !asksPerson(board.cards, card)
}

/** What an approved part wants of the person, in Home's words; null while it wants nothing. */
export function pullMove({ cards }: Cards, part: BoardCard) {
  if (part.state !== "shipped" || !asksPerson(cards, part)) return null
  const asks = pullOf(part)?.asks
  return asks === undefined
    ? { words: PULL_REQUEST_FIRST, move: "Create pull request" }
    : { words: asks, move: "Open the pull request" }
}

/** The card as its lane shows it: an approved part that wants something stands among the person's cards. */
export function laneCard(board: Cards, card: BoardCard): BoardCard {
  const wants = pullMove(board, card)
  return wants ? { ...card, state: "needs-you", status: wants.move } : card
}

const closed = ({ state }: BoardCard) => state === "idea" || state === "scheduled"

export type PartMark = "shipped" | "work" | "you" | "failed" | "waits" | "next" | "dropped"

const MARKS: Partial<Record<BoardCard["state"], PartMark>> = {
  shipped: "shipped",
  active: "work",
  "needs-you": "you",
  failed: "failed",
}

/** Which merges a part waits for. It can start from one commit in its own repository, so one of those stays unmerged. */
function mergeWords(board: BoardState, part: BoardCard, waits: BoardCard[]): string {
  const elsewhere = waits.filter((card) => !fromCommit(board, part, card))
  const here = waits.length - elsewhere.length
  const named = elsewhere.length > 0 && here === 1 ? elsewhere : waits
  const either = elsewhere.length === 0 && here === 2
  const names = named.map(({ title }) => title).join(either ? " or " : " and ")
  return `After ${names} ${named.length > 1 && !either ? "are" : "is"} merged`
}

/** What a part waits for, by name: the parts to ship, else those a commit or only the merge is missing of. */
function waitWords(board: BoardState, part: BoardCard): string | undefined {
  const waits = closed(part) ? unmet(board, part).flatMap((id) => dependency(board, id) ?? []) : []
  const open = waits.filter(({ state }) => state !== "shipped")
  const commits = waits.filter(
    (card) => card.change === "uncommitted" && fromCommit(board, part, card),
  )
  const first = [open, commits].find((each) => each.length > 0)
  if (first) {
    const names = first.map(({ title }) => title).join(" and ")
    if (first === open) return `After ${names}`
    return `After ${names} ${first.length > 1 ? "are" : "is"} committed`
  }
  if (waits.length > 0) return mergeWords(board, part, waits)
  if (part.state === "scheduled") return part.status
  return part.state === "idea" ? "After the Plan is approved" : undefined
}

export function partRow(board: BoardState, part: BoardCard): { mark: PartMark; words: string } {
  if (!counts(part)) return { mark: "dropped", words: `Dropped: ${part.dropped}` }
  const waits = waitWords(board, part)
  if (waits) return { mark: "waits", words: waits }
  const wants = pullMove(board, part)
  if (wants) return { mark: "you", words: wants.words }
  const landed = part.state === "shipped" && part.landed === true
  return { mark: MARKS[part.state] ?? "next", words: landed ? "Merged" : cardStatus(part) }
}
