import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { readLive } from "../live/read.ts"
import { projectRuntimeDir, type RepoRef, taskDir, taskRuntimeDir } from "../paths.ts"
import { listRuns } from "../run/registry.ts"
import { loadTask, readSession, type Task } from "../task/store.ts"
import { heldFor } from "./held.ts"
import { liveOf } from "./live.ts"
import { revivesFailedPlan, sameProgress } from "./remote-status.ts"
import type { BoardCard, BoardState } from "./types.ts"
import { workflowState } from "./workflow-state.ts"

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

/** The agent that works on the task, or did last: by its own signs, else by the session it recorded. */
export async function taskAgent(ctx: Ctx, task: Task): Promise<string | undefined> {
  const signals = await readLive(ctx, task).catch(() => null)
  return signals?.agent ?? (await readSession(ctx, task))?.agent
}

/** An open card as it stands now: held for the person, and what its task does. Shown, never saved. */
async function showLive(ctx: Ctx, repo: RepoRef, card: BoardCard) {
  const open = card.state === "active" || card.state === "needs-you"
  if (!open || !card.task || card.remote) return
  const task = await linkedTask(ctx, repo, card.task)
  if (task === null) return
  const held = card.state === "active" ? await heldFor(ctx, task) : null
  // A held card still keeps its place for the next start.
  if (held !== null) Object.assign(card, { state: "needs-you", status: held.status })
  card.live = await liveOf(ctx, task, held?.since)
}

export async function readProgress(ctx: Ctx, repo: RepoRef, state: BoardState) {
  for (const card of state.cards) {
    if ((await updateProgress(ctx, repo, card)) === "missing") {
      // Project the recovery state without writing to the ledger on a read.
      if (card.state !== "archived" && card.state !== "shipped") card.state = "needs-you"
      card.status = "Workflow unavailable"
      continue
    }
    await showLive(ctx, repo, card)
  }
  return state
}
