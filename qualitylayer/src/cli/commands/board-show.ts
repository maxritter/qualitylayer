// `qualitylayer board show B-1 --parts | --wait`: one card in short, now or once it needs somebody.

import { getCard } from "../../core/board/actions.ts"
import { sessionOf } from "../../core/board/card-session.ts"
import { unconfirmedStart } from "../../core/board/ledger-actions.ts"
import { readProgress } from "../../core/board/progress.ts"
import { pullOf } from "../../core/board/progress-pull.ts"
import { counts, unmet } from "../../core/board/search.ts"
import { readLedger, snapshot } from "../../core/board/store.ts"
import type { BoardCard, BoardState } from "../../core/board/types.ts"
import { projectRuntimeDir, taskRuntimeDir } from "../../core/paths.ts"
import { waitForRuntimeChange, waitSliceMs } from "../../core/run/watch-runtime.ts"
import { ok, type Result } from "../../ctx.ts"
import type { CardCall } from "./board-change.ts"

const partsOf = (board: BoardState, id: string) => board.cards.filter((card) => card.partOf === id)

const open = (card: BoardCard) => card.state === "scheduled" || card.state === "active"
const stops = (card: BoardCard) => card.state === "needs-you" || card.state === "failed"

/**
 * What the agent of a large change does while its parts are built: each part asks the person itself, so it waits
 * for all of them, in one wait. Null for every other card.
 */
function wholeMove(board: BoardState, { id, stage, state }: BoardCard): string | null {
  const parts = partsOf(board, id)
  const built = stage === "implement" || stage === "verify"
  if (!built || state === "archived" || parts.length === 0) return null
  return parts.some((part) => counts(part) && part.state !== "shipped")
    ? "qualitylayer tasks --wait"
    : "qualitylayer done"
}

/** Whether anything will still happen to the card, or to a part of it, without somebody's move. */
function running(board: BoardState, card: BoardCard) {
  const parts = partsOf(board, card.id).filter(counts)
  // Its own task stays open while its parts are built, so the parts say when there is nothing left.
  const building = parts.length > 0 && card.stage !== "plan" ? parts : [card]
  return ![card, ...parts].some(stops) && building.some(open)
}

const MOVES: Record<BoardCard["state"], (card: BoardCard) => string | null> = {
  idea: ({ id, question }) =>
    question && question.answer === undefined
      ? `qualitylayer board sort ${id} --answer "<the person's choice>"`
      : `qualitylayer board start ${id}`,
  scheduled: ({ id }) => `qualitylayer board show ${id} --wait`,
  active: ({ id }) => `qualitylayer board show ${id} --wait`,
  "needs-you": ({ task }) => `qualitylayer inbox show ${task}`,
  failed: ({ id }) => `qualitylayer board retry ${id}`,
  shipped: () => null,
  archived: ({ id }) => `qualitylayer board restore ${id}`,
}

const partRow = (board: BoardState, part: BoardCard) => ({
  id: part.id,
  title: part.title,
  state: part.state,
  waits_for: unmet(board, part),
  ...(part.state === "scheduled" && part.status ? { status: part.status } : {}),
  ...(part.repository ? { repository: part.repository } : {}),
  ...(part.dropped ? { dropped: part.dropped } : {}),
  task: part.task ?? null,
  pull_request: pullOf(part)?.url ?? null,
})

export async function showCard({ ctx, repo, id, flags }: CardCall): Promise<Result<unknown>> {
  const read = async () => {
    const ledger = await readLedger(ctx, repo)
    const board = await readProgress(ctx, repo, snapshot(ledger))
    const card = getCard(board, id)
    return { board, card, claims: ledger.claims }
  }
  let now = await read()
  if (flags.wait && running(now.board, now.card)) {
    const slug = now.card.task?.split("~")[1]
    const settled = await waitForRuntimeChange(
      [projectRuntimeDir(ctx, repo.id), ...(slug ? [taskRuntimeDir(ctx, repo.id, slug)] : [])],
      async () => {
        const next = await read()
        return running(next.board, next.card) ? null : next
      },
      waitSliceMs(ctx),
    )
    now = settled ?? (await read())
  }
  const { board, card, claims } = now
  const waits = unmet(board, card)
  const held = card.state === "idea" && waits.length > 0
  const parts = partsOf(board, card.id)
  const first = (stops(card) ? undefined : parts.filter(counts).find(stops)) ?? card
  const claim = claims[first.id]
  const unsure = first.state === "failed" && claim?.attempted ? claim.machine : undefined
  const whole = first.state === "failed" ? null : wholeMove(board, card)
  const dropped = card.dropped !== undefined && !counts(card)
  const own = dropped ? MOVES.idea(card) : (whole ?? MOVES[first.state](first))
  const move = held ? `qualitylayer board show ${waits[0]} --wait` : own
  return ok({
    id: card.id,
    title: card.title,
    state: card.state,
    waits_for: waits,
    ...(dropped ? { dropped: card.dropped } : {}),
    parts: parts.map((part) => partRow(board, part)),
    task: card.task ?? null,
    session: sessionOf(ctx, card, claims[card.id]?.run),
    ...(unsure ? { held_up: unconfirmedStart(unsure) } : {}),
    next: unsure ? null : move,
  })
}
