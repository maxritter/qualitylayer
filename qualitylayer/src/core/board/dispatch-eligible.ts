import type { Ctx } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import { landingState } from "../ship/landing.ts"
import { linkedTask } from "./progress.ts"
import type { Ledger } from "./store.ts"
import type { BoardCard, BoardState, RemoteTaskBinding } from "./types.ts"

export const LOCAL_TARGET = "local"

export function cardTarget(card: Pick<BoardCard, "machine" | "remote">): string {
  return card.remote?.machine ?? card.machine ?? LOCAL_TARGET
}

async function isRemoteParentLanded(
  ctx: Ctx,
  repo: RepoRef,
  remote: RemoteTaskBinding,
  dependentBranch?: string,
): Promise<boolean> {
  if (remote.landed === true) return true
  if (!remote.shippedCommit || !/^[0-9a-f]{7,64}$/i.test(remote.shippedCommit)) return false
  const branch = dependentBranch ?? remote.branch
  await ctx.git.run(repo.root, ["fetch", "origin", "--", branch]).catch(() => {})
  const ancestor = await ctx.git.run(repo.root, [
    "merge-base",
    "--is-ancestor",
    remote.shippedCommit,
    `origin/${branch}`,
  ])
  return ancestor.code === 0
}

async function isCrossMachineDependencyLanded(
  ctx: Ctx,
  repo: RepoRef,
  parent: BoardCard,
  dependentBranch?: string,
): Promise<boolean> {
  if (parent.state !== "shipped") return false
  if (parent.remote) return isRemoteParentLanded(ctx, repo, parent.remote, dependentBranch)
  if (!parent.task) return true
  const task = await linkedTask(ctx, repo, parent.task)
  if (task?.stage !== "shipped") return false
  const landing = await landingState(ctx, task)
  return landing?.state === "landed"
}

async function dependencyReady(
  ctx: Ctx,
  repo: RepoRef,
  board: Pick<BoardState, "cards">,
  card: BoardCard,
): Promise<boolean> {
  for (const id of card.dependsOn ?? [])
    if (!(await parentReady(ctx, repo, board, card, id))) return false
  return true
}

async function parentReady(
  ctx: Ctx,
  repo: RepoRef,
  board: Pick<BoardState, "cards">,
  card: BoardCard,
  id: string,
): Promise<boolean> {
  const parent = board.cards.find((x) => x.id === id)
  if (parent?.state !== "shipped") return false
  if (cardTarget(parent) === cardTarget(card)) return true
  return isCrossMachineDependencyLanded(ctx, repo, parent, card.branch)
}

function isTargetBlocked(db: Ledger, target: string, missing: Set<string>): boolean {
  return db.cards.some((c) => {
    if (missing.has(c.id)) return false
    const claim = db.claims[c.id]
    const cardT = claim?.machine ?? cardTarget(c)
    if (cardT !== target) return false
    if (c.state === "failed" && claim?.attempted) return true
    if (c.state === "scheduled" && claim?.attempted && claim.machine !== undefined) return true
    return c.stage === "plan" && (c.state === "active" || c.status === "Answer a question")
  })
}

export async function firstReady(
  ctx: Ctx,
  repo: RepoRef,
  board: Pick<BoardState, "cards">,
  cards: BoardCard[],
) {
  for (const card of cards) if (await dependencyReady(ctx, repo, board, card)) return card
  return undefined
}

export async function eligiblePerMachine(
  ctx: Ctx,
  repo: RepoRef,
  db: Ledger,
  missing: Set<string>,
  localAgents?: string[],
): Promise<BoardCard[]> {
  if (db.paused) return []
  const scheduled = db.cards.filter((c) => c.state === "scheduled")
  const installed = (c: BoardCard) => !localAgents || localAgents.includes(c.agent)
  const picked: BoardCard[] = []
  for (const target of new Set(scheduled.map(cardTarget))) {
    if (isTargetBlocked(db, target, missing)) continue
    const waiting = scheduled.filter(
      (c) => cardTarget(c) === target && (target !== LOCAL_TARGET || installed(c)),
    )
    const card = await firstReady(ctx, repo, db, waiting)
    if (card) picked.push(card)
  }
  return picked
}
