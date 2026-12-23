import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { stageBlocked, stageGateHold } from "../factory-runtime/stage-hold.ts"
import { openGate } from "../gate/gate-types.ts"
import { livenessOf } from "../live/liveness.ts"
import { readLive } from "../live/read.ts"
import { projectRuntimeDir, type RepoRef, taskDir, taskRuntimeDir } from "../paths.ts"
import { STOPPED_LABEL, stoppedReason } from "../run/contracts.ts"
import { listRuns } from "../run/registry.ts"
import { shipStatePath } from "../ship/closing-record.ts"
import { landingView } from "../ship/landing.ts"
import { pageDue } from "../stop/page-due.ts"
import { isArchived } from "../task/archive.ts"
import { openQuestion } from "../task/question-store.ts"
import { loadTask, readmeFrontmatter, readSession, type Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import { revivesFailedPlan, sameProgress } from "./remote-status.ts"
import { type BoardCard, type BoardState, REVIEW_STAGE } from "./types.ts"

export function cardSlug(repo: RepoRef, id: string) {
  const [project, slug, ...extra] = id.split("~")
  if (project !== repo.id || !slug || !/^[a-zA-Z0-9_-]+$/.test(slug) || extra.length)
    throw Error("Choose a task in this project.")
  return slug
}
type WorkflowState = Pick<
  BoardCard,
  "stage" | "state" | "status" | "shipped" | "shippedAt" | "landed"
>

async function shippedState(ctx: Ctx, task: Task): Promise<WorkflowState> {
  const [fm, landing] = await Promise.all([
    readmeFrontmatter(ctx, task),
    landingView(ctx, task).catch(() => null),
  ])
  const shipped = String(fm.shipped ?? "")
  const receipt = await ctx.fs
    .readFile(shipStatePath(task))
    .then((raw) => JSON.parse(raw)?.shipped)
    .catch(() => undefined)
  const shippedAt = Number.isFinite(receipt) ? Number(receipt) : Date.parse(shipped)
  return {
    stage: task.stage,
    state: "shipped",
    status: "Shipped",
    shipped,
    shippedAt: Number.isFinite(shippedAt) ? shippedAt : undefined,
    ...(landing?.state === "landed" ? { landed: true } : {}),
  }
}

function waitingStatus(
  stage: string,
  waits: { question: unknown; gate: unknown; session: { state?: string } | null | undefined },
) {
  if (waits.question) return "Answer a question"
  if (waits.gate) return stage === "plan" ? "Review the Plan" : "Review the change"
  if (waits.session?.state === "waiting")
    return stage === "implement" ? "Start the build" : "Resume task"
  return undefined
}

function activeStatus(stage: string) {
  if (stage === "plan") return "Planning"
  return stage === "verify" ? "Verifying" : "Building"
}

/** The page of the open stop is still being drawn: the agents' work, as on every other surface. */
const drawing = async (ctx: Ctx, task: Task): Promise<boolean> =>
  (await pageDue(ctx, task, await readSession(ctx, task))) !== null

/** The open stop is still the agents': they draw its page or check the change again. */
const agentsHold = async (ctx: Ctx, task: Task): Promise<boolean> =>
  (await readVerifyMode(ctx, task)) === "rechecking" || (await drawing(ctx, task))

async function waitingNow(ctx: Ctx, task: Task, waits: Parameters<typeof waitingStatus>[1]) {
  const held = waits.gate && !waits.question && (await agentsHold(ctx, task))
  return held ? undefined : waitingStatus(task.stage, waits)
}

/** A factory's own stage waits at its gate or is out of fix rounds, and the person is called for it. */
async function stageCalls(ctx: Ctx, task: Task): Promise<boolean> {
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  const hold = stageGateHold(run) ?? stageBlocked(run)
  return hold !== null && !(await drawing(ctx, task))
}

export async function workflowState(ctx: Ctx, task: Task): Promise<WorkflowState> {
  const stage = task.stage
  if ((await isArchived(ctx, task)) || stage === "abandoned")
    return { stage, state: "archived", status: "Archived" }
  if (stage === "shipped") return shippedState(ctx, task)
  const [gate, question, session] = await Promise.all([
    openGate(ctx, task),
    openQuestion(ctx, task),
    readSession(ctx, task),
  ])
  const waiting = await waitingNow(ctx, task, { question, gate, session })
  if (waiting) return { stage, state: "needs-you", status: waiting }
  return { stage, state: "active", status: activeStatus(stage) }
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
