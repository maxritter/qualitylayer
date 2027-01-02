// The parts of a large change as its card shows them: where each stands, and what it waits for.

import { counts, dependency, fromCommit, heldUp, unmet } from "../../core/board/search.ts"
import type { BoardCard, BoardState } from "../../core/board/types.ts"
import { PULL_REQUEST_FIRST } from "../shell/landing-words.ts"
import { cardStatus } from "./presentation.ts"

type Cards = Pick<BoardState, "cards">

export const partsOf = (board: Cards, id: string) =>
  board.cards.filter((card) => card.partOf === id && card.state !== "archived")

const asksPerson = ({ state }: BoardCard) => state === "needs-you" || state === "failed"

/** A part is a row of its large change; one that waits for the person stands among their cards as well. */
export function rowOnly(board: Cards, card: BoardCard) {
  const whole = board.cards.find(({ id }) => id === card.partOf)
  return whole !== undefined && whole.state !== "archived" && !asksPerson(card)
}

const closed = ({ state }: BoardCard) => state === "idea" || state === "scheduled"

export type PartMark = "shipped" | "work" | "you" | "failed" | "waits" | "next" | "dropped"

const MARKS: Partial<Record<BoardCard["state"], PartMark>> = {
  shipped: "shipped",
  active: "work",
  "needs-you": "you",
  failed: "failed",
}

/** What a part waits for, by name: the parts to ship, else those a commit or only the merge is missing of. */
function waitWords(board: BoardState, part: BoardCard): string | undefined {
  const waits = closed(part) ? unmet(board, part).flatMap((id) => dependency(board, id) ?? []) : []
  const open = waits.filter(({ state }) => state !== "shipped")
  const commits = waits.filter(
    (card) => card.change === "uncommitted" && fromCommit(board, part, card),
  )
  const first = [open, commits, waits].find((each) => each.length > 0)
  if (first) {
    const names = first.map(({ title }) => title).join(" and ")
    if (first === open) return `After ${names}`
    const is = first.length > 1 ? "are" : "is"
    return `After ${names} ${is} ${first === commits ? "committed" : "merged"}`
  }
  if (part.state === "scheduled") return part.status
  return part.state === "idea" ? "After the Plan is approved" : undefined
}

export function partRow(board: BoardState, part: BoardCard): { mark: PartMark; words: string } {
  if (!counts(part)) return { mark: "dropped", words: `Dropped: ${part.dropped}` }
  const waits = waitWords(board, part)
  if (waits) return { mark: "waits", words: waits }
  if (heldUp(board.cards, part).length > 0) return { mark: "you", words: PULL_REQUEST_FIRST }
  const landed = part.state === "shipped" && part.landed === true
  return { mark: MARKS[part.state] ?? "next", words: landed ? "Merged" : cardStatus(part) }
}
