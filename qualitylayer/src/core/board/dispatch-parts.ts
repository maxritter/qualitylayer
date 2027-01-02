// The parts of a large change: cards with `partOf`. The person approves the whole Plan once, and that
// approval covers the parts as they stood on the Board then. A part that changed since is their decision
// again, so its own Plan asks for them, and what waits for it waits on.

import { createHash } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import { byCode } from "../code-order.ts"
import { PLAN_TARGET } from "../gate/gate-types.ts"
import type { RepoRef } from "../paths.ts"
import { isArchived } from "../task/archive.ts"
import { readEvents, type Task } from "../task/store.ts"
import { linkedTask } from "./progress.ts"
import { type Covered, type Ledger, record } from "./store.ts"
import type { BoardCard } from "./types.ts"

/** It builds in a copy of its repository of its own, which may be another one than the Board's. */
export const isPart = ({ partOf, repository }: Pick<BoardCard, "partOf" | "repository">) =>
  partOf !== undefined || repository !== undefined

/** The cards, and what the approvals of whole Plans covered as the Board keeps it. */
type Parts = Pick<Ledger, "cards" | "covered">

export type WholePlan = { card: BoardCard; task: Task; covered: Covered }

/** What a part does, where and after what. Its agent, its rank and its label are not the Plan's. */
function scopeOf(card: BoardCard): string {
  const { title, context, repository, dependsOn = [], factory } = card
  const said = context.map(({ kind, text, source, ref }) => [kind, text, source, ref])
  return createHash("sha256")
    .update(JSON.stringify([title, said, repository, [...dependsOn].sort(byCode), factory]))
    .digest("hex")
}

/** When the person last approved the Plan, or changed it by asking; null where no Plan was approved. */
async function approvedAt(ctx: Ctx, task: Task): Promise<number | null> {
  const last = (await readEvents(ctx, task)).findLast(({ event, target, decision, by }) => {
    if (event === "gate_decided") return target === PLAN_TARGET && decision === "approved"
    return event === "plan_auto_approved" || (event === "plan_amended" && by === "user")
  })
  return typeof last?.ts === "number" ? last.ts : null
}

/** What the last approval covers: as the Board keeps it, else read from the cards it has just covered. */
async function coveredBy(ctx: Ctx, board: Parts, card: BoardCard, task: Task) {
  const approved = await approvedAt(ctx, task)
  if (approved === null) return null
  const before = board.covered?.[card.id]
  if (before?.approved === approved) return { card, task, covered: before }
  const parts: Covered["parts"] = {}
  for (const part of board.cards.filter(({ partOf }) => partOf === card.id)) {
    const scope = scopeOf(part)
    if (part.updated <= approved || before?.parts[part.id] === scope) parts[part.id] = scope
  }
  return { card, task, covered: { approved, parts } }
}

/** The approved Plan of a large change, "open" while it is not approved; null where it has none. */
async function planOfCard(
  ctx: Ctx,
  repo: RepoRef,
  board: Parts,
  card: BoardCard | undefined,
): Promise<WholePlan | "open" | null> {
  if (!card?.task || card.remote) return null
  const task = await linkedTask(ctx, repo, card.task)
  if (task === null) return null
  if (task.stage === "plan" || task.stage === "abandoned" || (await isArchived(ctx, task)))
    return "open"
  return coveredBy(ctx, board, card, task)
}

export const planOfPart = (ctx: Ctx, repo: RepoRef, board: Parts, part: BoardCard) =>
  planOfCard(
    ctx,
    repo,
    board,
    part.partOf ? board.cards.find(({ id }) => id === part.partOf) : undefined,
  )

/** Whether the person approved this part with the whole Plan, exactly as it stands now. */
export const coversPart = (plan: WholePlan | "open" | null, part: BoardCard): plan is WholePlan =>
  plan !== null && plan !== "open" && plan.covered.parts[part.id] === scopeOf(part)

/** Covered now and not before, and not dropped since. */
const isNew = ({ id, state, dropped }: BoardCard, covered: Covered, before?: Covered) =>
  state === "idea" && dropped === undefined && covered.parts[id] && !before?.parts[id]

/**
 * An approval seen for the first time is kept with the Board and queues the parts it covers, in one save;
 * one returned to Ideas later stays there.
 */
export async function queueApproved(ctx: Ctx, repo: RepoRef, db: Ledger): Promise<void> {
  const wholes = new Set(db.cards.flatMap(({ partOf }) => partOf ?? []))
  for (const card of db.cards.filter(({ id }) => wholes.has(id))) {
    const plan = await planOfCard(ctx, repo, db, card)
    const before = db.covered?.[card.id]
    if (plan === null || plan === "open" || plan.covered === before) continue
    const now = ctx.clock.now()
    for (const part of db.cards)
      if (isNew(part, plan.covered, before)) {
        part.state = "scheduled"
        part.updated = now
        db.claims[part.id] = { root: repo.root, key: "", agent: part.agent }
      }
    db.covered = { ...db.covered, [card.id]: plan.covered }
    record(db, "QualityLayer", `Queued the parts of ${card.id} · ${card.title}`, now)
  }
}
