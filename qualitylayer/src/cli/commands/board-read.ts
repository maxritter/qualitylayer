// The reads of `qualitylayer board`: which cards an operation lists, and each read's reply.

import { getCard } from "../../core/board/actions.ts"
import { nextIdea } from "../../core/board/next.ts"
import { recentFirst } from "../../core/board/order.ts"
import { readProgress } from "../../core/board/progress.ts"
import { hasLabel, matchingCards, waitingFor } from "../../core/board/search.ts"
import { readLedger, snapshot } from "../../core/board/store.ts"
import type { BoardState } from "../../core/board/types.ts"
import { typedAs } from "../../core/run/asked-to-loosen.ts"
import { ok, type Result } from "../../ctx.ts"
import { boardLines, nextLines } from "../plain-lines.ts"
import type { CardCall } from "./board-change.ts"

export const READ_OPS = ["list", "show", "search", "activity", "history", "pending", "context"]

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
    matchesFlag(card.priority, f.priority) &&
    (!f.label || hasLabel(card, f.label))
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

export async function readBoard({ ctx, repo, id, flags, typed }: CardCall, op: string) {
  const state = await readProgress(ctx, repo, snapshot(await readLedger(ctx, repo)))
  if (op === "show" || op === "context")
    return ok({ revision: state.revision, card: getCard(state, id) })
  if (op === "activity") return ok({ revision: state.revision, activity: state.activity })
  const waits = waitingFor(state)
  selectCards(state, op, id, flags as Record<string, string>)
  const { activity: _events, ...listed } = state
  return { ok: true as const, data: listed, terminalText: boardLines(state, waits, typed) }
}

/** `board next`: the idea to go on with, and how; it reads only, also while starts are paused. */
export async function nextCard({ ctx, repo, flags }: CardCall): Promise<Result<unknown>> {
  const state = await readProgress(ctx, repo, snapshot(await readLedger(ctx, repo)))
  const label = typeof flags.label === "string" ? flags.label : undefined
  const { revision, paused } = state
  const found = await nextIdea(ctx, repo, state, label)
  if ("waiting" in found) {
    const which = label ? ` with the label ${label}` : ""
    const message = found.waiting.length
      ? `No idea${which} is ready: each one waits for another.`
      : `There is no idea${which} on the Board.`
    const data = { revision, message, waiting: found.waiting }
    return { ok: true, data, terminalText: nextLines(data) }
  }
  const { context: _held, ...card } = found.card
  const data = {
    revision,
    card,
    ...(found.context ? { context: found.context } : {}),
    moves: [
      {
        what: "plan it in this session",
        move: `qualitylayer ${typedAs(["task", "start", card.title, "--card", card.id])}`,
      },
      {
        what: `have the App start its agent${paused ? ", once starts are resumed" : ""}`,
        move: `qualitylayer board start ${card.id}`,
      },
    ],
  }
  return { ok: true, data, terminalText: nextLines({ ...data, card: found.card }) }
}
