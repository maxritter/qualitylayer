import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { readLive } from "../live/read.ts"
import { projectRuntimeDir, type RepoRef, taskDir, taskRuntimeDir } from "../paths.ts"
import { listRuns } from "../run/registry.ts"
import { pullRequestLife } from "../ship/pr-life-view.ts"
import { currentRequest } from "../ship/pr-merge-order.ts"
import { waitingWords } from "../ship/pr-words.ts"
import { STAGE_ORDER } from "../task/stages.ts"
import { loadTask, readSession, type Task } from "../task/store.ts"
import { heldFor } from "./held.ts"
import { liveOf } from "./live.ts"
import type { PartLive } from "./progress-pull.ts"
import { revivesFailedPlan, sameProgress } from "./remote-status.ts"
import { counts } from "./search.ts"
import type { BoardCard, BoardState } from "./types.ts"
import { workflowState } from "./workflow-state.ts"

export { workflowState } from "./workflow-state.ts"

/** The Board's own checkout. */
type Here = Pick<RepoRef, "root" | "id">

const rank = ({ stage }: Task) => STAGE_ORDER.indexOf(stage)

export function cardSlug(repo: Pick<RepoRef, "id">, id: string) {
  const [project, slug, ...extra] = id.split("~")
  if (project !== repo.id || !slug || !/^[a-zA-Z0-9_-]+$/.test(slug) || extra.length)
    throw Error("Choose a task in this project.")
  return slug
}
/** The folders a project is checked out in, as `project.json` keeps them. */
async function checkoutsOf(ctx: Ctx, project: string): Promise<string[]> {
  const file = join(projectRuntimeDir(ctx, project), "project.json")
  const saved = (await ctx.fs.exists(file)) ? JSON.parse(await ctx.fs.readFile(file)) : null
  return (saved?.paths ?? []).filter((root: unknown) => typeof root === "string")
}

/** The project a card's task is in: a part may build in another repository than its board's. */
function projectOf(repo: Here, ref: string): Here {
  const [id = ""] = ref.split("~")
  if (!/^[a-zA-Z0-9._-]+$/.test(id) || id.startsWith(".")) throw Error("Choose a saved task.")
  return { ...repo, id }
}

/**
 * The card's task, as the checkout it is worked on in has it: a merge brings its documents into the other ones
 * as they were committed. Without one on record, where it got furthest. None here does not mean it is gone.
 */
export async function linkedTask(ctx: Ctx, repo: Here, ref: string): Promise<Task | null> {
  const at = projectOf(repo, ref)
  const slug = cardSlug(at, ref)
  const own = at.id === repo.id ? [repo.root] : []
  const roots = [...new Set([...own, ...(await checkoutsOf(ctx, at.id))])]
  const read = await Promise.all(roots.map((root) => loadTask(ctx, { ...at, root }, slug)))
  const copies = read.filter((copy) => copy !== null)
  const [first] = copies
  if (!first || copies.length === 1) return first ?? null
  const session = await readSession(ctx, first)
  const worked = copies.find(({ repoRoot }) => repoRoot === session?.checkout)
  return worked ?? copies.reduce((one, other) => (rank(other) > rank(one) ? other : one), first)
}

export async function canRecover(ctx: Ctx, repo: Here, ref: string) {
  const at = projectOf(repo, ref)
  const slug = cardSlug(at, ref)
  if (
    (at.id === repo.id && (await ctx.fs.exists(taskDir(repo.root, slug)))) ||
    (await ctx.fs.exists(taskRuntimeDir(ctx, at.id, slug)))
  )
    return false
  return !listRuns(ctx.home).some(
    (r) => r.task === ref && ["running", "starting", "validated"].includes(r.status),
  )
}
export async function updateProgress(ctx: Ctx, repo: Here, card: BoardCard) {
  // Remote-bound cards are synced from their target machine; local filesystem reads must never
  // overwrite them with "Workflow unavailable" when that machine is offline.
  if (!card.task || card.state === "scheduled" || card.remote) return false
  const task = await linkedTask(ctx, repo, card.task)
  if (!task) return (await canRecover(ctx, repo, card.task)) ? "missing" : false
  const info = await workflowState(ctx, task)
  // A Plan document is created before launch. Only later workflow evidence
  // can resolve a lost acknowledgement without starting the planner twice.
  if (revivesFailedPlan(card, info.state, info.stage)) return false
  const landing = info.landed === card.landed && info.change === card.change
  if (info.state === card.state && sameProgress(card, info) && landing) return false
  delete card.error
  Object.assign(card, info)
  if (!info.shipped) delete card.shipped
  if (!info.shippedAt) delete card.shippedAt
  if (!info.landed) delete card.landed
  if (!info.change) delete card.change
  return true
}

/** The agent that works on the task, or did last: by its own signs, else by the session it recorded. */
export async function taskAgent(ctx: Ctx, task: Task): Promise<string | undefined> {
  const signals = await readLive(ctx, task).catch(() => null)
  return signals?.agent ?? (await readSession(ctx, task))?.agent
}

/** The pull request of a part, which ships alone. */
async function pullLive(ctx: Ctx, card: BoardCard, task: Task): Promise<PartLive> {
  const pull = card.partOf ? await pullRequestLife(ctx, task) : null
  if (!pull) return {}
  const { url, number, state } = pull
  const asks = task.stage === "shipped" ? waitingWords(currentRequest(pull)) : null
  return { pull: { url, number, state, ...(asks ? { asks } : {}) } }
}

/** An open card as it stands now: held for the person, and what its task does. Shown, never saved. */
async function showLive(ctx: Ctx, repo: RepoRef, card: BoardCard) {
  const open = card.state === "active" || card.state === "needs-you"
  if (!(open || card.partOf) || !card.task || card.remote) return
  const task = await linkedTask(ctx, repo, card.task)
  if (task === null) return
  const pull = await pullLive(ctx, card, task)
  if (!open) {
    card.live = pull
    return
  }
  // That the agent of a dropped part stopped is what the person asked for.
  const held = card.state === "active" && counts(card) ? await heldFor(ctx, task) : null
  // A held card still keeps its place for the next start.
  if (held !== null) Object.assign(card, { state: "needs-you", status: held.status })
  const live: PartLive = { ...(await liveOf(ctx, task, held?.since)), ...pull }
  card.live = live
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
