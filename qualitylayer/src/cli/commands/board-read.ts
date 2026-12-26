// The reads of `qualitylayer board`: which cards an operation lists, and each read's reply.

import { getCard } from "../../core/board/actions.ts"
import { recentFirst } from "../../core/board/order.ts"
import { readProgress } from "../../core/board/progress.ts"
import { matchingCards } from "../../core/board/search.ts"
import { readLedger, snapshot } from "../../core/board/store.ts"
import type { BoardState } from "../../core/board/types.ts"
import type { RepoRef } from "../../core/paths.ts"
import { type Ctx, ok } from "../../ctx.ts"
import { boardLines } from "../plain-lines.ts"

export const READ_OPS = [
  "list",
  "show",
  "search",
  "inbox",
  "activity",
  "history",
  "pending",
  "context",
]

function matchesMachineFlag(card: BoardState["cards"][number], flag?: string): boolean {
  if (!flag) return true
  const target = card.remote?.machine ?? card.machine
  if (flag === "this" || flag === "local") return target === undefined
  return target === flag
}

const OP_STATES: Record<string, readonly string[]> = {
  history: ["shipped", "archived"],
  pending: ["scheduled"],
}

const matchesFlag = (value: string | undefined, flag: string | undefined) => !flag || value === flag

function cardMatches(card: BoardState["cards"][number], op: string, f: Record<string, string>) {
  const opStates = OP_STATES[op]
  const flagsMatch =
    matchesFlag(card.state, f.state) &&
    matchesFlag(card.agent, f.agent) &&
    matchesFlag(card.priority, f.priority)
  return (
    flagsMatch &&
    matchesMachineFlag(card, f.machine) &&
    (!opStates || opStates.includes(card.state))
  )
}

export function selectCards(
  state: BoardState,
  op: string,
  id: string | undefined,
  f: Record<string, string>,
) {
  const q = f.query ?? (op === "search" ? id : "") ?? ""
  const includeArchived =
    op === "history" || f.state === "archived" || (op === "list" && !f.filter && !q)
  state.cards = matchingCards(state, q, f.filter ?? "all", includeArchived).filter((c) =>
    cardMatches(c, op, f),
  )
  if (op === "history")
    state.cards.sort((a, b) =>
      a.state === b.state ? recentFirst(a, b) : a.state === "shipped" ? -1 : 1,
    )
}

export async function readBoard(
  ctx: Ctx,
  repo: RepoRef,
  op: string,
  id: string | undefined,
  f: Record<string, string>,
) {
  const state = await readProgress(ctx, repo, snapshot(await readLedger(ctx, repo)))
  if (op === "show" || op === "context")
    return ok({ revision: state.revision, card: getCard(state, id) })
  if (op === "inbox") return ok({ revision: state.revision, inbox: state.inbox })
  if (op === "activity") return ok({ revision: state.revision, activity: state.activity })
  selectCards(state, op, id, f)
  const words = op === "search" && id ? ` ${JSON.stringify(id)}` : ""
  return { ok: true as const, data: state, terminalText: boardLines(state, `board ${op}${words}`) }
}
