// The Board's requests in the demo (`fetch.ts`): every board at once, one project's board, and what is done on it.

import type { BoardAction } from "../../core/board/types.ts"
import type { createDemoBoard } from "./board.ts"
import { DEMO_BOARD_PRODUCT_SOURCES } from "./board-product.ts"
import { json } from "./fetch-json.ts"
import { refusalWords } from "./refusal.ts"

type DemoBoard = ReturnType<typeof createDemoBoard>
type BoardState = ReturnType<DemoBoard["read"]>

const refused = (message: string, status: number) => json({ ok: false, error: { message } }, status)

const BOARD = /^\/api\/projects\/([^/]+)\/board$/

type Shown = { board: DemoBoard; product: boolean }

const visibleCards = ({ cards }: BoardState, product: boolean) =>
  product
    ? cards
    : cards.map((card) => ({
        ...card,
        context: card.context.filter((item) => item.kind !== "story" && item.kind !== "research"),
      }))

function everyBoard({ board, product }: Shown): Response {
  const boards = (board.projects?.() ?? []).map(({ id, name }) => {
    const state = board.read(id)
    const { revision, paused, activity, inbox } = state
    const cards = visibleCards(state, product)
    return { project: id, name, board: { revision, paused, activity, inbox, cards } }
  })
  return json({ ok: true, boards, unavailable: [], agents: board.read("pay").agents })
}

const oneBoard = ({ product }: Shown, project: string, value: BoardState): Response =>
  json({
    ok: true,
    ...value,
    cards: visibleCards(value, product),
    sources: [
      ...(value.sources ?? []),
      ...(product && project === "pay" ? DEMO_BOARD_PRODUCT_SOURCES : []),
    ],
  })

function act(shown: Shown, project: string, body: Record<string, unknown>): Response {
  if (typeof body.op !== "string") return refused("Choose a Board action.", 400)
  try {
    return oneBoard(shown, project, shown.board.write(project, body as BoardAction))
  } catch (reason) {
    return refused(refusalWords(reason), 400)
  }
}

export type BoardRequest = {
  pathname: string
  method: string
  body: () => Promise<Record<string, unknown>>
}

/** The answer to a Board request, or null for any other; without a board there is nothing to show. */
export async function demoBoardAnswer(
  board: DemoBoard | undefined,
  product: boolean,
  { pathname, method, body }: BoardRequest,
): Promise<Response | null> {
  const every = method === "GET" && pathname === "/api/boards"
  const named = BOARD.exec(pathname)?.[1]
  if (!every && named === undefined) return null
  if (!board)
    return every
      ? json({ ok: true, boards: [], unavailable: [], agents: [] })
      : refused("Board is unavailable.", 404)
  const shown = { board, product }
  if (named === undefined) return everyBoard(shown)
  const project = decodeURIComponent(named)
  if (method === "GET") return oneBoard(shown, project, board.read(project))
  return method === "POST"
    ? act(shown, project, await body())
    : refused("Unknown Board action.", 405)
}
