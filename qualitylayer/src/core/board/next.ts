import type { Ctx } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import { contextFor } from "./dispatch-context.ts"
import { firstReady } from "./dispatch-eligible.ts"
import { priorityFirst } from "./order.ts"
import { dependency, hasLabel } from "./search.ts"
import type { BoardCard, BoardState } from "./types.ts"

export type NextIdea =
  | { card: BoardCard; context?: string }
  | { waiting: { id: string; title: string; waits_for: string }[] }

/** What the card holds; a source that is gone is said, so the idea stays readable. */
const contextOf = (ctx: Ctx, repo: RepoRef, card: BoardCard) =>
  contextFor(ctx, repo, card).catch(
    (cause: Error) => `${cause.message}\n${JSON.stringify(card.context, null, 2)}`,
  )

/** The cards still to ship, each by id and title; all of them when only a merge is missing. */
function waitsFor(board: BoardState, ids: string[]) {
  const open = ids.filter((id) => dependency(board, id)?.state !== "shipped")
  return (open.length ? open : ids)
    .map((id) => [id, dependency(board, id)?.title].filter(Boolean).join(" · "))
    .join("; ")
}

/** The first idea that waits for nothing, by priority and then the Board's order. It only reads. */
export async function nextIdea(
  ctx: Ctx,
  repo: RepoRef,
  board: BoardState,
  label?: string,
): Promise<NextIdea> {
  const ideas = board.cards
    .filter((card) => card.state === "idea" && (!label || hasLabel(card, label)))
    .sort(priorityFirst)
  const card = await firstReady(ctx, repo, board, ideas)
  if (card)
    return { card, ...(card.context.length > 0 && { context: await contextOf(ctx, repo, card) }) }
  return {
    waiting: ideas.map(({ id, title, dependsOn = [] }) => ({
      id,
      title,
      waits_for: waitsFor(board, dependsOn),
    })),
  }
}
