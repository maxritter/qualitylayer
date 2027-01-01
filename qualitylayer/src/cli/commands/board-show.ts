// `qualitylayer board show B-1 --parts | --wait`: one card in short, now or once it needs somebody.

import { getCard } from "../../core/board/actions.ts"
import { sessionOf } from "../../core/board/card-session.ts"
import { readProgress } from "../../core/board/progress.ts"
import { unmet } from "../../core/board/search.ts"
import { readLedger, snapshot } from "../../core/board/store.ts"
import type { BoardCard, BoardState } from "../../core/board/types.ts"
import { projectRuntimeDir, taskRuntimeDir } from "../../core/paths.ts"
import { waitForRuntimeChange, waitSliceMs } from "../../core/run/watch-runtime.ts"
import { ok, type Result } from "../../ctx.ts"
import type { CardCall } from "./board-change.ts"

const partsOf = (board: BoardState, id: string) => board.cards.filter((card) => card.partOf === id)

const atWork = (card: BoardCard) => card.state === "scheduled" || card.state === "active"

/** Whether anything will still happen to the card without somebody's move. */
function running(board: BoardState, card: BoardCard) {
  if (atWork(card)) return true
  const parts = partsOf(board, card.id)
  const stuck = parts.some((part) => part.state === "needs-you" || part.state === "failed")
  return card.state === "idea" && !stuck && parts.some(atWork)
}

const MOVES: Record<BoardCard["state"], (card: BoardCard) => string | null> = {
  idea: ({ id, question }) =>
    question && question.answer === undefined
      ? `qualitylayer board sort ${id} --answer "<the person's choice>"`
      : `qualitylayer board start ${id}`,
  scheduled: ({ id }) => `qualitylayer board show ${id} --wait`,
  active: ({ id }) => `qualitylayer board show ${id} --wait`,
  "needs-you": ({ task }) => `qualitylayer inbox show ${task?.split("~")[1]}`,
  failed: ({ id }) => `qualitylayer board retry ${id}`,
  shipped: () => null,
  archived: ({ id }) => `qualitylayer board restore ${id}`,
}

export async function showCard({ ctx, repo, id, flags }: CardCall): Promise<Result<unknown>> {
  const read = async () => {
    const ledger = await readLedger(ctx, repo)
    const board = await readProgress(ctx, repo, snapshot(ledger))
    const card = getCard(board, id)
    return { board, card, claimed: ledger.claims[card.id]?.run }
  }
  let now = await read()
  if (flags.wait && running(now.board, now.card)) {
    const slug = now.card.task?.split("~")[1]
    const dir = slug ? taskRuntimeDir(ctx, repo.id, slug) : projectRuntimeDir(ctx, repo.id)
    const settled = await waitForRuntimeChange(
      dir,
      async () => {
        const next = await read()
        return running(next.board, next.card) ? null : next
      },
      waitSliceMs(ctx),
    )
    now = settled ?? (await read())
  }
  const { board, card, claimed } = now
  const waits = unmet(board, card)
  const held = card.state === "idea" && waits.length > 0
  return ok({
    id: card.id,
    title: card.title,
    state: card.state,
    waits_for: waits,
    parts: partsOf(board, card.id).map(({ id, title, state }) => ({ id, title, state })),
    task: card.task ?? null,
    session: sessionOf(ctx, card, claimed),
    next: held ? `qualitylayer board show ${waits[0]} --wait` : MOVES[card.state](card),
  })
}
