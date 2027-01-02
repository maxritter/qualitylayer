// The task and the agent session behind a card, and what a refusal says about a card at work.

import type { Ctx } from "../../ctx.ts"
import type { RunRecord } from "../run/contracts.ts"
import { listRuns } from "../run/registry.ts"
import { takesUp } from "./ledger-actions.ts"
import { Conflict, type Ledger } from "./store.ts"
import type { BoardAction, BoardCard } from "./types.ts"

/** The Board and the card that started a session, which its start's key names. */
export function boardStartOf({ idempotencyKey }: Pick<RunRecord, "idempotencyKey">) {
  const [, project, card] = /^board:(.+)~(B-\d+):/.exec(idempotencyKey) ?? []
  return project && card ? { project, card } : null
}

export const ENDED: readonly string[] = ["stopped", "failed"]

/** The session that works on the card's task, else the one its start opened. */
export function sessionOf(ctx: Ctx, card: BoardCard, claimed?: string): string | null {
  const live = card.task
    ? listRuns(ctx.home).find((run) => run.task === card.task && !ENDED.includes(run.status))
    : undefined
  return live?.id ?? claimed ?? null
}

function atWork(ctx: Ctx, card: BoardCard, claimed?: string): string {
  const session = sessionOf(ctx, card, claimed)
  const task = card.task ? `task ${card.task}` : "its task is not open yet"
  const stop = session
    ? `session ${session}. Stop it with qualitylayer sessions stop ${session}`
    : "no App session: the agent that took it stops in its own window"
  const put = card.task
    ? `; qualitylayer board archive-task ${card.id} --asked "<their words>" puts the task away`
    : ""
  return `${card.id} is started: ${task}, ${stop}${put}.`
}

/** A card at work is changed through its task: the refusal names both, and what stops it. */
export function refuseStarted(ctx: Ctx, db: Ledger, a: BoardAction) {
  const card = db.cards.find(({ id }) => id === a.id)
  if (!card || takesUp(card, a)) return
  const claim = db.claims[card.id]
  if (card.task && card.state !== "scheduled" && a.op !== "retry")
    throw Error(atWork(ctx, card, claim?.run))
  const releasingRemote = Boolean(claim?.machine) && (a.op === "withdraw" || a.op === "archive")
  if (claim?.attempted && card.state === "scheduled" && !releasingRemote)
    throw new Conflict(atWork(ctx, card, claim.run))
}
