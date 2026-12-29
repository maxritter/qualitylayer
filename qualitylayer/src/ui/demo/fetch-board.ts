// The Board's requests in the demo (`fetch.ts`): every board at once, one project's board, and what is done on it.

import type { BoardAction } from "../../core/board/types.ts"
import type { createDemoBoard } from "./board.ts"
import { json } from "./fetch-json.ts"
import { refusalWords } from "./refusal.ts"

type DemoBoard = ReturnType<typeof createDemoBoard>
type BoardState = ReturnType<DemoBoard["read"]>

const refused = (message: string, status: number) => json({ ok: false, error: { message } }, status)

const BOARD = /^\/api\/projects\/([^/]+)\/board$/

function everyBoard(board: DemoBoard): Response {
  const boards = (board.projects?.() ?? []).map(({ id, name }) => {
    const state = board.read(id)
    const { revision, paused, activity, inbox, cards } = state
    return { project: id, name, board: { revision, paused, activity, inbox, cards } }
  })
  return json({ ok: true, boards, unavailable: [], agents: board.read("pay").agents })
}

const oneBoard = (value: BoardState) => json({ ok: true, ...value })

function act(board: DemoBoard, project: string, body: Record<string, unknown>): Response {
  if (typeof body.op !== "string") return refused("Choose a Board action.", 400)
  try {
    return oneBoard(board.write(project, body as BoardAction))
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
  { pathname, method, body }: BoardRequest,
): Promise<Response | null> {
  const every = method === "GET" && pathname === "/api/boards"
  const named = BOARD.exec(pathname)?.[1]
  if (!every && named === undefined) return null
  if (!board)
    return every
      ? json({ ok: true, boards: [], unavailable: [], agents: [] })
      : refused("Board is unavailable.", 404)
  if (named === undefined) return everyBoard(board)
  const project = decodeURIComponent(named)
  if (method === "GET") return oneBoard(board.read(project))
  return method === "POST"
    ? act(board, project, await body())
    : refused("Unknown Board action.", 405)
}
