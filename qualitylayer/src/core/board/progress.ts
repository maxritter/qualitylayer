import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { livenessOf } from "../live/liveness.ts"
import { readLive } from "../live/read.ts"
import { projectRuntimeDir, type RepoRef, taskDir, taskRuntimeDir } from "../paths.ts"
import { STOPPED_LABEL, stoppedReason } from "../run/contracts.ts"
import { listRuns } from "../run/registry.ts"
import { loadTask } from "../task/store.ts"
import { revivesFailedPlan, sameProgress } from "./remote-status.ts"
import { type BoardCard, type BoardState, REVIEW_STAGE } from "./types.ts"
import { stageCalls, workflowState } from "./workflow-state.ts"

export { workflowState } from "./workflow-state.ts"

export function cardSlug(repo: RepoRef, id: string) {
  const [project, slug, ...extra] = id.split("~")
  if (project !== repo.id || !slug || !/^[a-zA-Z0-9_-]+$/.test(slug) || extra.length)
    throw Error("Choose a task in this project.")
  return slug
}
// A board is shared by the checkouts. A missing local copy alone does not mean the task is gone.
export async function linkedTask(ctx: Ctx, repo: RepoRef, ref: string) {
  const slug = cardSlug(repo, ref)
  const here = await loadTask(ctx, repo, slug)
  if (here) return here
  const file = join(projectRuntimeDir(ctx, repo.id), "project.json")
  const project = (await ctx.fs.exists(file)) ? JSON.parse(await ctx.fs.readFile(file)) : null
  for (const root of project?.paths ?? []) {
    if (typeof root !== "string" || root === repo.root) continue
    const other = await loadTask(ctx, { ...repo, root }, slug)
    if (other) return other
  }
  return null
}

export async function canRecover(ctx: Ctx, repo: RepoRef, ref: string) {
  const slug = cardSlug(repo, ref)
  if (
    (await ctx.fs.exists(taskDir(repo.root, slug))) ||
    (await ctx.fs.exists(taskRuntimeDir(ctx, repo.id, slug)))
  )
    return false
  return !listRuns(ctx.home).some(
    (r) => r.task === ref && ["running", "starting", "validated"].includes(r.status),
  )
}
export async function updateProgress(ctx: Ctx, repo: RepoRef, card: BoardCard) {
  // Remote-bound cards are synced from their target machine; local filesystem reads must never
  // overwrite them with "Workflow unavailable" when that machine is offline.
  if (!card.task || card.state === "scheduled" || card.remote) return false
  const task = await linkedTask(ctx, repo, card.task)
  if (!task) return (await canRecover(ctx, repo, card.task)) ? "missing" : false
  const info = await workflowState(ctx, task)
  // A Plan document is created before launch. Only later workflow evidence
  // can resolve a lost acknowledgement without starting the planner twice.
  if (revivesFailedPlan(card, info.state, info.stage)) return false
  if (info.state === card.state && sameProgress(card, info) && info.landed === card.landed)
    return false
  delete card.error
  Object.assign(card, info)
  if (!info.shipped) delete card.shipped
  if (!info.shippedAt) delete card.shippedAt
  if (!info.landed) delete card.landed
  return true
}
/**
 * What an open task waits on that its records alone do not say, as Home and the sidebar do: a factory's
 * own stage at its gate or out of fix rounds, or an agent that stopped.
 */
async function heldFor(ctx: Ctx, repo: RepoRef, card: BoardCard): Promise<string | null> {
  if (card.state !== "active" || !card.task || card.remote) return null
  const task = await linkedTask(ctx, repo, card.task)
  if (!task) return null
  if (await stageCalls(ctx, task)) return REVIEW_STAGE
  if (stoppedReason(latestBuild(ctx, card.task)?.intent) !== null) return STOPPED_LABEL
  const signals = await readLive(ctx, task).catch(() => null)
  const ended = signals !== null && livenessOf(signals, ctx.clock.now()).state === "stopped"
  return ended ? STOPPED_LABEL : null
}

/** A newer build of the task supersedes what an earlier one stopped on. */
const latestBuild = (ctx: Ctx, ref: string) =>
  listRuns(ctx.home)
    .filter((run) => run.purpose.kind === "task" && run.purpose.task === ref)
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0]

export async function readProgress(ctx: Ctx, repo: RepoRef, state: BoardState) {
  for (const card of state.cards) {
    if ((await updateProgress(ctx, repo, card)) === "missing") {
      // Project the recovery state without writing to the ledger on a read.
      if (card.state !== "archived" && card.state !== "shipped") card.state = "needs-you"
      card.status = "Workflow unavailable"
      continue
    }
    const held = await heldFor(ctx, repo, card)
    if (held === null) continue
    // Shown, never saved: the card still holds its place for the next start.
    card.state = "needs-you"
    card.status = held
  }
  return state
}
