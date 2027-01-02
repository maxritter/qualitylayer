import type { Ctx } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import { fail } from "./dispatch-context.ts"
import { releaseDropped } from "./ledger-actions.ts"
import {
  bindStartedRemote,
  type RemoteBoardBridge,
  type RemoteDispatchOutcome,
} from "./remote-bridge.ts"
import { applyRemoteStatus, type RemoteStatusSnapshot } from "./remote-status.ts"
import { type Ledger, record, transact } from "./store.ts"
import type { BoardCard } from "./types.ts"

const SYNCED_STATES = new Set<BoardCard["state"]>(["active", "needs-you"])

const needsStatus = (card: BoardCard) =>
  SYNCED_STATES.has(card.state) || (card.state === "shipped" && card.remote?.landed !== true)

/** The uncertain starts to look up and the remote tasks to refresh, read in one ledger pass. */
async function remoteWork(ctx: Ctx, repo: RepoRef) {
  return transact(ctx, repo, async (db) => ({
    starts: db.cards.flatMap((card) => {
      const claim = db.claims[card.id]
      return claim?.machine && claim.attempted && claim.key
        ? [{ id: card.id, machine: claim.machine, key: claim.key }]
        : []
    }),
    tasks: db.cards.flatMap((card) =>
      card.remote && needsStatus(card)
        ? [{ id: card.id, machine: card.remote.machine, task: card.remote.task }]
        : [],
    ),
  }))
}

function settleLookup(ctx: Ctx, db: Ledger, cardId: string, outcome: RemoteDispatchOutcome | null) {
  const card = db.cards.find((c) => c.id === cardId)
  const claim = db.claims[cardId]
  if (!card || !claim?.attempted || !claim.machine) return
  if (outcome === null) {
    // 404: remote confirmed it never received or persisted this key. Clear key + re-queue cleanly, unless it was dropped.
    claim.attempted = false
    claim.key = ""
    if (releaseDropped(db, card, ctx.clock.now())) return
    delete card.error
    card.state = "scheduled"
    card.status = "Waiting to start"
    record(db, "QualityLayer", `Retrying start for ${card.id}`, ctx.clock.now(), card)
  } else if (outcome.status === "started") {
    const change = { db, card, claim, now: ctx.clock.now() }
    bindStartedRemote(change, outcome, "QualityLayer", "Recovered")
  } else if (outcome.status === "failed") {
    claim.attempted = false
    claim.key = ""
    const message = outcome.error || "Remote planner failed. Check the machine and retry."
    fail(ctx, db, card, Error(message))
  } else if (outcome.status === "pending" && card.status !== "Starting on remote") {
    card.status = "Starting on remote"
    record(db, "QualityLayer", `Waiting for remote start ${card.id}`, ctx.clock.now(), card)
  }
  // outcome.status === "unknown": keep claim.attempted = true until reachable again.
}

function settleStatus(ctx: Ctx, db: Ledger, cardId: string, snap: RemoteStatusSnapshot) {
  const card = db.cards.find((c) => c.id === cardId)
  if (!card?.remote) return
  const applied = applyRemoteStatus(card, snap, ctx.clock.now())
  if (applied === true)
    record(db, "QualityLayer", `${card.id} · ${card.status}`, ctx.clock.now(), card)
  if (applied !== "missing" || card.status === "Workflow unavailable") return
  if (card.state !== "archived" && card.state !== "shipped") card.state = "needs-you"
  card.status = "Workflow unavailable"
  record(db, "QualityLayer", `${card.id} · Workflow unavailable`, ctx.clock.now(), card)
}

/**
 * Reconcile in-flight or uncertain remote claims (`claim.machine` + `claim.attempted`)
 * and refresh status for active/shipped-unlanded remote cards before scheduling new ones.
 */
export async function reconcileRemoteCards(
  ctx: Ctx,
  repo: RepoRef,
  remote: RemoteBoardBridge,
): Promise<boolean> {
  const work = await remoteWork(ctx, repo)
  if (!work.ok) return false
  const lookups = new Map<string, RemoteDispatchOutcome | null>()
  for (const { id, machine, key } of work.data.starts)
    lookups.set(id, await remote.lookup(machine, key))
  const statuses = new Map<string, RemoteStatusSnapshot>()
  for (const { id, machine, task } of work.data.tasks) {
    const snap = await remote.status(machine, task)
    if (snap) statuses.set(id, snap)
  }
  if (lookups.size > 0 || statuses.size > 0)
    await transact(ctx, repo, async (db) => {
      for (const [id, outcome] of lookups) settleLookup(ctx, db, id, outcome)
      for (const [id, snap] of statuses) settleStatus(ctx, db, id, snap)
    })
  // Only request a bounded follow-up when the remote server is actively running a pending job.
  // Offline / unknown targets stay quiet until reconnect ("machines-changed") wakes watchBoards.
  return [...lookups.values()].some((outcome) => outcome?.status === "pending")
}
