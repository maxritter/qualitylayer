// The parts of a large change as its card shows them: where each stands, and what it waits for.

import { counts, dependency, unmet } from "../../core/board/search.ts"
import type { BoardCard, BoardState } from "../../core/board/types.ts"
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

/** What a part waits for, by name: the parts to ship, else those only a merge is missing of. */
function waitWords(board: BoardState, part: BoardCard): string | undefined {
  const ids = closed(part) ? unmet(board, part) : []
  const open = ids.filter((id) => dependency(board, id)?.state !== "shipped")
  const names = (open.length ? open : ids).map((id) => dependency(board, id)?.title ?? id)
  if (names.length) return `After ${names.join(" and ")}${open.length ? "" : " merged"}`
  if (part.state === "scheduled") return part.status
  return part.state === "idea" ? "After the Plan is approved" : undefined
}

export function partRow(board: BoardState, part: BoardCard): { mark: PartMark; words: string } {
  if (!counts(part)) return { mark: "dropped", words: `Dropped: ${part.dropped}` }
  const waits = waitWords(board, part)
  if (waits) return { mark: "waits", words: waits }
  const landed = part.state === "shipped" && part.landed === true
  return { mark: MARKS[part.state] ?? "next", words: landed ? "Merged" : cardStatus(part) }
}

/** How many of the parts the large change counts have shipped. */
export function shippedOf(cards: BoardCard[]) {
  const counted = cards.filter(counts)
  return { shipped: counted.filter(({ state }) => state === "shipped").length, of: counted.length }
}

/** The name of a repository, from its project id or as the part says it. */
export const repositoryName = (repository: string) => repository.replace(/-[0-9a-f]{12}$/, "")
