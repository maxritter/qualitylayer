// One card's start on this computer, up to its agent's launch: its checkout, its task and the run it takes.

import { randomUUID } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import { isNativeAgent } from "../agents/ids.ts"
import { readConfig } from "../config.ts"
import { type RepoRef, resolveRepo } from "../paths.ts"
import type { RunSettings, StartRequest } from "../run/contracts.ts"
import { listRuns } from "../run/registry.ts"
import { readSession, type Task } from "../task/store.ts"
import { factorySelectionOf } from "./card-factory.ts"
import { coverPlan, provision } from "./card-task.ts"
import { contextFor } from "./dispatch-context.ts"
import { provisionPart } from "./dispatch-copy.ts"
import { coversPart, isPart, planOfPart } from "./dispatch-parts.ts"
import { type Claim, type Ledger, record } from "./store.ts"
import type { BoardCard } from "./types.ts"

export type PreparedLocal = {
  request: StartRequest
  context: string
  id: string
  /** A part's task, in the copy of the repository made for it. */
  copy?: Task
}

export const runOf = (ctx: Ctx, claim?: Claim) =>
  claim?.key ? listRuns(ctx.home).find((run) => run.idempotencyKey === claim.key) : undefined

/** A run that is recorded and not up yet: the same start brings it up. */
export const COMING: readonly string[] = ["validated", "starting"]

/** The checkout a card's start was asked from, while it is still there. */
async function askedCheckout(ctx: Ctx, repo: RepoRef, root: string | undefined) {
  if (!root || root === repo.root) return repo
  const found = await resolveRepo({
    ...ctx,
    env: { cwd: () => root, get: (key) => ctx.env.get(key) },
  })
  if (!found.ok || found.data.id !== repo.id)
    throw Error("The selected checkout is no longer available. Restore it and retry.")
  return found.data
}

/** The task is somebody's already: another run has it, or a session had it past its Plan. */
async function isTaken(ctx: Ctx, task: Task, key: string): Promise<boolean> {
  const ref = refOf(task)
  const live = ["running", ...COMING]
  return (
    listRuns(ctx.home).some(
      (run) => run.task === ref && run.idempotencyKey !== key && live.includes(run.status),
    ) ||
    // A factory may begin after the Plan: then no agent had the task yet.
    (task.stage !== "plan" && (await readSession(ctx, task)) !== null)
  )
}

const refOf = ({ repoId, slug }: Task) => `${repoId}~${slug}`

function requestFor(
  card: BoardCard,
  task: Task,
  key: string,
  { model, effort }: Pick<RunSettings, "model" | "effort">,
): StartRequest {
  const at = { id: task.repoId, root: task.repoRoot, commonDir: "" }
  const factory = factorySelectionOf(at, card)
  const phase = task.stage === "plan" ? { phase: "planning" as const } : {}
  return {
    agent: card.agent as StartRequest["agent"],
    purpose: { kind: "task", task: refOf(task), ...phase },
    cwd: task.repoRoot,
    idempotencyKey: key,
    works: "checkout",
    mode: "plain",
    ...(factory ? { factory } : {}),
    settings: { answers: "app", ...(card.agent === "pi" ? {} : { model, effort }) },
  }
}

export async function prepareLocal(
  ctx: Ctx,
  repo: RepoRef,
  db: Ledger,
  card: BoardCard,
  save: () => Promise<void>,
): Promise<PreparedLocal | undefined> {
  const { agent } = card
  if (!isNativeAgent(agent)) throw Error("Select an installed agent.")
  const note = (words: string) =>
    record(db, "QualityLayer", `${words} ${card.id}`, ctx.clock.now(), card)
  const before = db.claims[card.id]
  const began = runOf(ctx, before)
  if (before && began && !["failed", ...COMING].includes(began.status)) {
    before.run = began.id
    card.state = "active"
    note("Recovered")
    return
  }
  const config = await readConfig(ctx)
  if (!config.agents[agent].enabled) throw Error("Enable this agent in Settings before retrying.")
  const part = isPart(card)
  const place = part ? repo : await askedCheckout(ctx, repo, before?.root)
  const plan = await planOfPart(ctx, repo, db, card)
  const covered = coversPart(plan, card)
  const context = await contextFor(ctx, place, card, { plan, covered })
  // A start that failed takes a new run; one that only stopped goes on with its own.
  const key = (began?.status !== "failed" && before?.key) || newKey(repo, card)
  const claim: Claim = { root: place.root, key, agent, attempted: true }
  db.claims[card.id] = claim
  note("Preparing")
  await save()
  const made = part
    ? await provisionPart(ctx, repo, { db, card, claim })
    : await provision(ctx, place, card, db, !!before?.key)
  const task = covered ? await coverPlan(ctx, made, plan.task) : made
  if (await isTaken(ctx, task, key)) {
    card.state = "active"
    note("Reused")
    return
  }
  if (task.stage === "plan" && !covered && task.gateMode !== "two-gates")
    throw Error(
      "This task keeps the approval cadence it started with, and the board plans only with both approvals. Continue it from its task page.",
    )
  card.state = "scheduled"
  note("Starting")
  const request = requestFor(card, task, key, config.planning.defaults[agent])
  return { request, context, id: card.id, ...(part ? { copy: task } : {}) }
}

/** One run's key names the Board and the card that started it (`boardStartOf`). */
const newKey = (repo: RepoRef, card: BoardCard) => `board:${repo.id}~${card.id}:${randomUUID()}`
