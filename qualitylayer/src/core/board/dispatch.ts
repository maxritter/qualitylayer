import { randomUUID } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import { isNativeAgent } from "../agents/ids.ts"
import { readConfig } from "../config.ts"
import type { RepoRef } from "../paths.ts"
import type { RunRecord, StartRequest } from "../run/contracts.ts"
import { listRuns } from "../run/registry.ts"
import type { Task } from "../task/store.ts"
import { factorySelectionOf } from "./card-factory.ts"
import { coverPlan, provision } from "./card-task.ts"
import { contextFor, fail } from "./dispatch-context.ts"
import { pinnedCheckout, provisionPart, setUpCopy } from "./dispatch-copy.ts"
import { cardTarget, eligiblePerMachine, LOCAL_TARGET } from "./dispatch-eligible.ts"
import { coversPart, isPart, planOfPart, queueApproved } from "./dispatch-parts.ts"
import { reconcileRemoteCards } from "./dispatch-reconcile.ts"
import { claimRemoteCandidates, launchRemote } from "./dispatch-remote.ts"
import { updateProgress } from "./progress.ts"
import type { RemoteBoardBridge } from "./remote-bridge.ts"
import { type Claim, type Ledger, record, transact } from "./store.ts"
import type { BoardCard } from "./types.ts"

export type Launcher = (
  req: StartRequest,
  context: string,
) => Promise<Pick<RunRecord, "id" | "status" | "error" | "task">>

type DispatchResult = {
  /** True when at least one remote dispatch is still pending/uncertain and needs a follow-up check. */
  pendingRemote: boolean
}

type PreparedLocal = {
  request: StartRequest
  context: string
  key: string
  id: string
  /** A part's task, in the copy of the repository made for it. */
  copy?: Task
}

async function prepareLocal(
  ctx: Ctx,
  repo: RepoRef,
  db: Ledger,
  card: BoardCard,
  save: () => Promise<void>,
): Promise<PreparedLocal | undefined> {
  if (!isNativeAgent(card.agent)) throw Error("Select an installed agent.")
  const existing = db.claims[card.id]
  if (existing?.attempted) {
    const run = listRuns(ctx.home).find((r) => r.idempotencyKey === existing.key)
    if (!run) throw Error("Start confirmation was lost. Inspect the linked task before resuming.")
    existing.run = run.id
    card.state = "active"
    record(db, "QualityLayer", `Recovered ${card.id}`, ctx.clock.now(), card)
    return
  }
  const config = await readConfig(ctx)
  if (!config.agents[card.agent].enabled)
    throw Error("Enable this agent in Settings before retrying.")
  const chosen = existing?.root && existing.root !== repo.root ? existing : undefined
  // A part has no checkout before its copy is made, whatever folder its start was asked from.
  const fresh = isPart(card) && !chosen?.key
  const place = chosen && !fresh ? await pinnedCheckout(ctx, repo, card, chosen.root) : repo
  const plan = await planOfPart(ctx, repo, db, card)
  const covered = coversPart(plan, card)
  const context = await contextFor(ctx, isPart(card) ? repo : place, card, { plan, covered })
  const claim: Claim = {
    root: place.root,
    key: `board:${randomUUID()}`,
    agent: card.agent,
    attempted: false,
  }
  db.claims[card.id] = claim
  record(db, "QualityLayer", `Preparing ${card.id}`, ctx.clock.now(), card)
  await save()
  const made = fresh
    ? await provisionPart(ctx, repo, { db, card, claim, save })
    : await provision(ctx, place, card, db, !!existing?.key)
  const task = covered ? await coverPlan(ctx, made, plan.task) : made
  if (task.stage !== "plan") {
    record(db, "QualityLayer", `Reused ${card.id}`, ctx.clock.now(), card)
    return
  }
  if (!covered && task.gateMode !== "two-gates")
    throw Error(
      "This task keeps the approval cadence it started with, and the board plans only with both approvals. Continue it from its task page.",
    )
  if (
    listRuns(ctx.home).some(
      (r) => r.task === card.task && ["starting", "running", "validated"].includes(r.status),
    )
  ) {
    card.state = "active"
    record(db, "QualityLayer", `Reused ${card.id}`, ctx.clock.now(), card)
    return
  }
  claim.attempted = true
  card.state = "scheduled"
  record(db, "QualityLayer", `Starting ${card.id}`, ctx.clock.now(), card)
  await save()
  const defaults = config.planning.defaults[card.agent]
  const factorySelection = factorySelectionOf(
    { ...place, id: task.repoId, root: task.repoRoot },
    card,
  )
  const request: StartRequest = {
    agent: card.agent,
    purpose: { kind: "task", task: `${task.repoId}~${task.slug}`, phase: "planning" },
    cwd: task.repoRoot,
    idempotencyKey: claim.key,
    works: "checkout",
    mode: "plain",
    ...(factorySelection ? { factory: factorySelection } : {}),
    settings: {
      answers: "app",
      ...(card.agent === "pi" ? {} : { model: defaults.model, effort: defaults.effort }),
    },
  }
  return { request, context, key: claim.key, id: card.id, ...(isPart(card) ? { copy: task } : {}) }
}

async function launchLocal(
  ctx: Ctx,
  repo: RepoRef,
  start: PreparedLocal,
  launch: Launcher,
): Promise<void> {
  const { copy, key } = start
  const ready = copy ? setUpCopy(ctx, copy, key) : Promise.resolve()
  const outcome = await ready
    .then(() => launch(start.request, start.context))
    .catch((error: unknown) => ({
      error: error instanceof Error ? error.message : "Could not start agent.",
      status: "failed" as const,
      id: "",
    }))
  const recorded = await transact(ctx, repo, async (db) => {
    const claim = db.claims[start.id],
      card = db.cards.find((c) => c.id === start.id)
    if (!card || claim?.key !== start.key) return
    const live = listRuns(ctx.home).find((r) => r.idempotencyKey === claim.key)
    if (outcome.status === "failed" && (!live || live.status === "failed")) {
      claim.attempted = false
      fail(ctx, db, card, Error(outcome.error || "Planner failed. Check the agent and retry."))
      return
    }
    claim.run = live?.id ?? outcome.id
    card.state = "active"
    card.status = "Planning"
    record(db, card.agent, `Started planning ${card.id}`, ctx.clock.now(), card)
  })
  if (!recorded.ok) throw Error(recorded.error.message)
}

function recoverFailedStart(ctx: Ctx, db: Ledger, card: BoardCard) {
  const claim = db.claims[card.id]
  if (card.state !== "failed" || !claim?.attempted || claim.machine) return
  const run = listRuns(ctx.home).find((r) => r.idempotencyKey === claim.key)
  if (run?.status === "failed") {
    claim.attempted = false
    fail(ctx, db, card, Error(run.error || "Check the agent and retry."))
  } else if (run && ["running", "starting", "validated"].includes(run.status)) {
    claim.run = run.id
    card.state = "active"
    delete card.error
    record(db, "QualityLayer", `Recovered ${card.id}`, ctx.clock.now(), card)
  }
}

/** Bring every card up to date and return the ones whose workflow is missing. */
async function refreshCards(ctx: Ctx, repo: RepoRef, db: Ledger) {
  const missing = new Set<string>()
  for (const card of db.cards) {
    recoverFailedStart(ctx, db, card)
    const changed = await updateProgress(ctx, repo, card)
    if (changed === "missing") missing.add(card.id)
    else if (changed)
      record(db, "QualityLayer", `${card.id} · ${card.status}`, ctx.clock.now(), card)
  }
  return missing
}

async function prepareStarts(
  ctx: Ctx,
  repo: RepoRef,
  db: Ledger,
  save: () => Promise<void>,
  agents?: string[],
) {
  const missing = await refreshCards(ctx, repo, db)
  await queueApproved(ctx, repo, db, save)
  const candidates = await eligiblePerMachine(ctx, repo, db, missing, agents)
  const locals: PreparedLocal[] = []
  const remotes: BoardCard[] = []
  for (const card of candidates) {
    if (cardTarget(card) !== LOCAL_TARGET) {
      remotes.push(structuredClone(card))
      continue
    }
    try {
      const start = await prepareLocal(ctx, repo, db, card, save)
      if (start) locals.push(start)
    } catch (e) {
      fail(ctx, db, card, e)
    }
  }
  return { locals, remotes }
}

export async function dispatchBoard(
  ctx: Ctx,
  repo: RepoRef,
  launch: Launcher,
  agents?: string[],
  remote?: RemoteBoardBridge,
): Promise<DispatchResult> {
  const reconciling = remote ? await reconcileRemoteCards(ctx, repo, remote) : false
  const pass = await transact(ctx, repo, (db, save) => prepareStarts(ctx, repo, db, save, agents))
  if (!pass.ok) throw Error(pass.error.message)
  const { locals, remotes } = pass.data
  const remoteStarts = remote ? await claimRemoteCandidates(ctx, repo, remote, remotes) : []
  // Launch all local & remote starts concurrently across distinct machines!
  const [, followUps] = await Promise.all([
    Promise.all(locals.map((s) => launchLocal(ctx, repo, s, launch))),
    Promise.all(
      remoteStarts.map(async (s) => !!remote && (await launchRemote(ctx, repo, s, remote))),
    ),
  ])
  return { pendingRemote: reconciling || followUps.includes(true) }
}
