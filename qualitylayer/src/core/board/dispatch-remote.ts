import { randomUUID } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import { contextFor, fail } from "./dispatch-context.ts"
import { planOfPart } from "./dispatch-parts.ts"
import { repositoryOf } from "./dispatch-place.ts"
import {
  bindStartedRemote,
  type RemoteBoardBridge,
  type RemoteTargetReady,
} from "./remote-bridge.ts"
import { localBranchSyncStatus } from "./repo-match.ts"
import { type Ledger, readLedger, record, transact } from "./store.ts"
import type { BoardCard } from "./types.ts"

type PreparedRemote = {
  machine: string
  id: string
  key: string
  checkout: string
  branch: string
  agent: string
  title: string
  contextMarkdown: string
}

type Candidate =
  | { action: "dispatch"; prepared: PreparedRemote }
  | { action: "wait"; status: string }
  | { action: "fail"; error: Error }

const refuse = (message: string): Candidate => ({ action: "fail", error: Error(message) })

function targetOf(
  card: BoardCard,
  ready: RemoteTargetReady,
): Candidate | { action: "ready"; checkout: string; branch?: string } {
  if (!ready.connected) return { action: "wait", status: "Waiting for machine" }
  if (ready.apiVersion === undefined)
    return refuse(
      ready.error || "Update QualityLayer on this machine to build Board tickets remotely.",
    )
  if (!ready.checkout)
    return refuse(
      ready.error || "Repository not found on this machine. Open the card to pick its folder.",
    )
  if (ready.agents && !ready.agents.includes(card.agent))
    return { action: "wait", status: "Waiting for agent" }
  return {
    action: "ready",
    checkout: ready.checkout,
    branch: card.branch ?? ready.defaultBranch,
  }
}

async function prepareRemoteCandidate(
  ctx: Ctx,
  repo: RepoRef,
  card: BoardCard,
  remote: RemoteBoardBridge,
  told: () => Promise<string>,
): Promise<Candidate> {
  const machine = card.machine
  if (!machine) return refuse("No target machine selected.")
  const target = targetOf(card, await remote.preflight(machine, repo, card))
  if (target.action !== "ready") return target
  const { checkout, branch } = target
  if (!branch) return refuse("Could not determine a target branch on this machine.")
  if (card.allowOriginBehind !== true) {
    const sync = await localBranchSyncStatus(ctx, repo.root, branch)
    if (sync.onTargetBranch && sync.aheadOfOrigin > 0)
      return refuse(
        `This checkout has ${sync.aheadOfOrigin} unpushed commit${sync.aheadOfOrigin === 1 ? "" : "s"} on ${branch}. Push first or allow starting from origin/${branch}.`,
      )
  }
  const contextMarkdown = await told()
  return {
    action: "dispatch",
    prepared: {
      machine,
      id: card.id,
      key: "", // filled/preserved inside transact
      checkout,
      branch,
      agent: card.agent,
      title: card.title,
      contextMarkdown,
    },
  }
}

function claimPrepared(
  ctx: Ctx,
  repo: RepoRef,
  db: Ledger,
  cardId: string,
  outcome: Candidate,
): PreparedRemote | null {
  const liveCard = db.cards.find((c) => c.id === cardId)
  if (liveCard?.state !== "scheduled" || db.claims[liveCard.id]?.attempted) return null
  if (outcome.action === "wait") {
    if (liveCard.status !== outcome.status) {
      liveCard.status = outcome.status
      record(db, "QualityLayer", `${liveCard.id} · ${outcome.status}`, ctx.clock.now(), liveCard)
    }
    return null
  }
  if (outcome.action === "fail") {
    fail(ctx, db, liveCard, outcome.error)
    return null
  }
  const stickyKey = db.claims[liveCard.id]?.key || `board:${randomUUID()}`
  db.claims[liveCard.id] = {
    root: repo.root,
    key: stickyKey,
    agent: liveCard.agent,
    machine: outcome.prepared.machine,
    branch: outcome.prepared.branch,
    checkout: outcome.prepared.checkout,
    attempted: true,
  }
  liveCard.status = "Starting on remote"
  record(db, "QualityLayer", `Starting ${liveCard.id}`, ctx.clock.now(), liveCard)
  return { ...outcome.prepared, key: stickyKey }
}

/**
 * Prepare remote candidates outside the ledger lock (preflight does network/git I/O),
 * then atomically claim their sticky keys inside transact() before dispatching!
 */
export async function claimRemoteCandidates(
  ctx: Ctx,
  repo: RepoRef,
  remote: RemoteBoardBridge,
  candidates: BoardCard[],
) {
  const prepared: PreparedRemote[] = []
  const board = candidates.length > 0 ? await readLedger(ctx, repo) : { cards: [] }
  for (const candidate of candidates) {
    const place = await repositoryOf(ctx, repo, candidate).catch((cause: Error) => cause)
    // A part on another machine is approved there as well: its approvals are kept where it is built.
    const told = async () => {
      const plan = await planOfPart(ctx, repo, board, candidate)
      return contextFor(ctx, repo, candidate, { plan, covered: false, elsewhere: true })
    }
    const outcome =
      place instanceof Error
        ? refuse(place.message)
        : await prepareRemoteCandidate(ctx, place, candidate, remote, told)
    const claimed = await transact(ctx, repo, async (db) =>
      claimPrepared(ctx, repo, db, candidate.id, outcome),
    )
    if (claimed.ok && claimed.data) prepared.push(claimed.data)
  }
  return prepared
}

async function sendRemoteStart(start: PreparedRemote, remote: RemoteBoardBridge) {
  const outcome = await remote.dispatch(start.machine, {
    idempotencyKey: start.key,
    checkout: start.checkout,
    branch: start.branch,
    agent: start.agent,
    cardId: start.id,
    title: start.title,
    contextMarkdown: start.contextMarkdown,
  })
  if (outcome.status !== "unknown") return outcome
  // If transport timed out or dropped mid-flight, try one immediate reconciliation lookup by sticky key.
  return (await remote.lookup(start.machine, start.key)) ?? outcome
}

export async function launchRemote(
  ctx: Ctx,
  repo: RepoRef,
  start: PreparedRemote,
  remote: RemoteBoardBridge,
): Promise<boolean> {
  const outcome = await sendRemoteStart(start, remote)
  let needsFollowUp = false
  const recorded = await transact(ctx, repo, async (db) => {
    const claim = db.claims[start.id],
      card = db.cards.find((c) => c.id === start.id)
    if (!card || claim?.key !== start.key) return
    if (outcome.status === "started") {
      const change = { db, card, claim, now: ctx.clock.now() }
      bindStartedRemote(change, outcome, card.agent, "Started planning")
    } else if (outcome.status === "pending") {
      needsFollowUp = true
      card.state = "scheduled"
      card.status = "Starting on remote"
      record(db, "QualityLayer", `Queued remote start ${card.id}`, ctx.clock.now(), card)
    } else if (outcome.status === "failed") {
      claim.attempted = false
      claim.key = ""
      const message = outcome.error || "Remote planner failed. Check the agent and retry."
      fail(ctx, db, card, Error(message))
    } else {
      // Uncertain delivery (timeout/disconnect): keep claim.attempted = true so reconciliation recovers it without double launch!
      fail(ctx, db, card, Error("Start confirmation was lost. Checking the target machine..."))
    }
  })
  if (!recorded.ok) throw Error(recorded.error.message)
  return needsFollowUp
}
