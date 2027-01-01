import type { Ctx } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import { contextFor } from "./dispatch-context.ts"
import { firstReady } from "./dispatch-eligible.ts"
import { coversPart, planOfPart } from "./dispatch-parts.ts"
import { priorityFirst } from "./order.ts"
import { dependency, hasLabel } from "./search.ts"
import { readLedger } from "./store.ts"
import type { BoardCard, BoardState } from "./types.ts"

export type NextIdea =
  | { card: BoardCard; context?: string }
  | { waiting: { id: string; title: string; waits_for: string }[] }

/** What the card holds; a source that is gone is said, so the idea stays readable. */
async function contextOf(ctx: Ctx, repo: RepoRef, board: BoardState, card: BoardCard) {
  const { covered } = await readLedger(ctx, repo)
  const plan = await planOfPart(ctx, repo, { ...board, covered }, card)
  return contextFor(ctx, repo, card, { plan, covered: coversPart(plan, card) }).catch(
    (cause: Error) => `${cause.message}\n${JSON.stringify(card.context, null, 2)}`,
  )
}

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
  if (card) {
    const told = card.context.length > 0 || card.partOf !== undefined
    return { card, ...(told && { context: await contextOf(ctx, repo, board, card) }) }
  }
  return {
    // A part that waits for no other waits for the approval of its whole.
    waiting: ideas.map(({ id, title, partOf, dependsOn = partOf ? [partOf] : [] }) => ({
      id,
      title,
      waits_for: waitsFor(board, dependsOn),
    })),
  }
}
