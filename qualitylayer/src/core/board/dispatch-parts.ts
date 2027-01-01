// The parts of a large change: cards with `partOf`. The person approves the whole Plan once, and that
// approval covers the parts as they stood on the Board then. A part that changed since is their decision
// again, so its own Plan asks for them, and what waits for it waits on.

import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { PLAN_TARGET } from "../gate/gate-types.ts"
import type { RepoRef } from "../paths.ts"
import { isArchived } from "../task/archive.ts"
import { readEvents, type Task } from "../task/store.ts"
import { linkedTask } from "./progress.ts"
import { type Ledger, record } from "./store.ts"
import type { BoardCard, BoardState } from "./types.ts"

/** It builds in a copy of its repository of its own, which may be another one than the Board's. */
export const isPart = ({ partOf, repository }: Pick<BoardCard, "partOf" | "repository">) =>
  partOf !== undefined || repository !== undefined

/** What an approval of the whole Plan covered: when it was given, and each part as it stood then. */
type Covered = { approved: number; parts: Record<string, string> }

export type WholePlan = {
  card: BoardCard
  task: Task
  covered: Covered
  /** Not kept yet: this approval is seen for the first time. */
  before?: Covered | null
}

const coveredPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "parts-approved.json")

/** What a part does, where and after what. Its agent, its rank and its label are not the Plan's. */
function scopeOf(card: BoardCard): string {
  const { title, context, repository, dependsOn = [], factory } = card
  const said = context.map(({ kind, text, source, ref }) => [kind, text, source, ref])
  return createHash("sha256")
    .update(JSON.stringify([title, said, repository, [...dependsOn].sort(), factory]))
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

async function coveredBy(ctx: Ctx, board: Pick<BoardState, "cards">, card: BoardCard, task: Task) {
  const approved = await approvedAt(ctx, task)
  if (approved === null) return null
  const path = coveredPath(task)
  const before: Covered | null = (await ctx.fs.exists(path))
    ? JSON.parse(await ctx.fs.readFile(path))
    : null
  if (before?.approved === approved) return { card, task, covered: before }
  const parts: Covered["parts"] = {}
  for (const part of board.cards.filter(({ partOf }) => partOf === card.id)) {
    const scope = scopeOf(part)
    if (part.updated <= approved || before?.parts[part.id] === scope) parts[part.id] = scope
  }
  return { card, task, covered: { approved, parts }, before }
}

/** The approved Plan of a large change, "open" while it is not approved; null where it has none. */
async function planOfCard(
  ctx: Ctx,
  repo: RepoRef,
  board: Pick<BoardState, "cards">,
  card: BoardCard | undefined,
): Promise<WholePlan | "open" | null> {
  if (!card?.task || card.remote) return null
  const task = await linkedTask(ctx, repo, card.task)
  if (task === null) return null
  if (task.stage === "plan" || task.stage === "abandoned" || (await isArchived(ctx, task)))
    return "open"
  return coveredBy(ctx, board, card, task)
}

export const planOfPart = (
  ctx: Ctx,
  repo: RepoRef,
  board: Pick<BoardState, "cards">,
  part: BoardCard,
) =>
  planOfCard(
    ctx,
    repo,
    board,
    part.partOf ? board.cards.find(({ id }) => id === part.partOf) : undefined,
  )

/** Whether the person approved this part with the whole Plan, exactly as it stands now. */
export const coversPart = (plan: WholePlan | "open" | null, part: BoardCard): plan is WholePlan =>
  plan !== null && plan !== "open" && plan.covered.parts[part.id] === scopeOf(part)

function queue(db: Ledger, { root }: RepoRef, part: BoardCard, at: number) {
  part.state = "scheduled"
  db.claims[part.id] = { root, key: "", agent: part.agent }
  record(db, "QualityLayer", `Queued ${part.id} · ${part.title}`, at, part)
}

/** An approval seen for the first time queues the parts it covers; one returned to Ideas later stays there. */
export async function queueApproved(
  ctx: Ctx,
  repo: RepoRef,
  db: Ledger,
  save: () => Promise<void>,
): Promise<void> {
  const wholes = new Set(db.cards.flatMap(({ partOf }) => partOf ?? []))
  for (const card of db.cards.filter(({ id }) => wholes.has(id))) {
    const plan = await planOfCard(ctx, repo, db, card)
    if (plan === null || plan === "open" || plan.before === undefined) continue
    for (const part of db.cards)
      if (part.state === "idea" && plan.covered.parts[part.id] && !plan.before?.parts[part.id])
        queue(db, repo, part, ctx.clock.now())
    await save()
    await ctx.fs.atomicWrite(coveredPath(plan.task), `${JSON.stringify(plan.covered)}\n`)
  }
}
