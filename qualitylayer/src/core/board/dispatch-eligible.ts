import type { Ctx } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import { landingState } from "../ship/landing.ts"
import type { Task } from "../task/store.ts"
import { isPart, planOfPart } from "./dispatch-parts.ts"
import { partStart } from "./dispatch-place.ts"
import { linkedTask } from "./progress.ts"
import type { Ledger } from "./store.ts"
import type { BoardCard, BoardState, RemoteTaskBinding } from "./types.ts"

export const LOCAL_TARGET = "local"

export function cardTarget(card: Pick<BoardCard, "machine" | "remote">): string {
  return card.remote?.machine ?? card.machine ?? LOCAL_TARGET
}

/** One plan at a time on each machine, and in each repository parts of a large change build in. */
const placeKey = (card: BoardCard, machine = cardTarget(card)) =>
  JSON.stringify([machine, card.repository ?? null])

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
  if (!parent.task || parent.landed === true) return true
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
  if (isPart(card) && !(await partReady(ctx, repo, board, card))) return false
  for (const id of card.dependsOn ?? [])
    if (!(await parentReady(ctx, repo, board, card, id))) return false
  return true
}

/** A part opens once the whole Plan is approved and what it waits for is where it starts. */
async function partReady(
  ctx: Ctx,
  repo: RepoRef,
  board: Pick<BoardState, "cards">,
  card: BoardCard,
): Promise<boolean> {
  if ((await planOfPart(ctx, repo, board, card)) === "open") return false
  // On another machine it starts from its remote: what it waits for has to be landed there.
  if (cardTarget(card) !== LOCAL_TARGET) return true
  const tasks = await shippedParents(ctx, repo, board, card)
  // A repository that is not here fails the start, which says so.
  return tasks !== null && (await partStart(ctx, repo, card, tasks).catch(() => true)) !== null
}

/** The tasks a card waits for, once all of them are shipped; one whose folder is gone counts when it landed. */
export async function shippedParents(
  ctx: Ctx,
  repo: RepoRef,
  board: Pick<BoardState, "cards">,
  card: BoardCard,
): Promise<Task[] | null> {
  const tasks: Task[] = []
  for (const id of card.dependsOn ?? []) {
    const parent = board.cards.find((one) => one.id === id)
    if (parent?.state !== "shipped") return null
    const task =
      parent.task && !parent.remote ? await linkedTask(ctx, repo, parent.task) : undefined
    if (task?.stage === "shipped") tasks.push(task)
    else if (!(await isCrossMachineDependencyLanded(ctx, repo, parent, card.branch))) return null
  }
  return tasks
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
  const together = cardTarget(parent) === cardTarget(card)
  if (together && (!isPart(card) || cardTarget(card) === LOCAL_TARGET)) return true
  return isCrossMachineDependencyLanded(ctx, repo, parent, card.branch)
}

function isPlaceBlocked(db: Ledger, place: string, missing: Set<string>): boolean {
  return db.cards.some((c) => {
    if (missing.has(c.id)) return false
    const claim = db.claims[c.id]
    if (placeKey(c, claim?.machine) !== place) return false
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
  for (const place of new Set(scheduled.map((c) => placeKey(c)))) {
    if (isPlaceBlocked(db, place, missing)) continue
    const waiting = scheduled.filter(
      (c) => placeKey(c) === place && (cardTarget(c) !== LOCAL_TARGET || installed(c)),
    )
    const card = await firstReady(ctx, repo, db, waiting)
    if (card) picked.push(card)
  }
  return picked
}
