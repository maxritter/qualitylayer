import type { Ctx } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import type { RunRecord, StartRequest } from "../run/contracts.ts"
import { fail } from "./dispatch-context.ts"
import { setUpCopy } from "./dispatch-copy.ts"
import { cardTarget, eligiblePerMachine, LOCAL_TARGET } from "./dispatch-eligible.ts"
import { COMING, type PreparedLocal, prepareLocal, runOf } from "./dispatch-local.ts"
import { queueApproved } from "./dispatch-parts.ts"
import { reconcileRemoteCards } from "./dispatch-reconcile.ts"
import { claimRemoteCandidates, launchRemote } from "./dispatch-remote.ts"
import { stopDropped } from "./drop-stop.ts"
import { releaseDropped } from "./ledger-actions.ts"
import { updateProgress } from "./progress.ts"
import type { RemoteBoardBridge } from "./remote-bridge.ts"
import { counts } from "./search.ts"
import { type Ledger, readLedger, record, transact } from "./store.ts"
import type { BoardCard } from "./types.ts"

export type Launcher = (
  req: StartRequest,
  context: string,
) => Promise<Pick<RunRecord, "id" | "status" | "error" | "task">>

type DispatchResult = {
  /** A remote start is still uncertain, or a part waits for code its remote did not give yet: look again soon. */
  pendingRemote: boolean
}

async function launchLocal(
  ctx: Ctx,
  repo: RepoRef,
  { id, request, context, copy }: PreparedLocal,
  launch: Launcher,
): Promise<void> {
  const ready = copy ? setUpCopy(ctx, copy) : Promise.resolve()
  const outcome = await ready
    .then(async () => {
      // Preparing a copy takes minutes, in which the person may drop the part.
      const { cards } = await readLedger(ctx, repo)
      if (cards.find((card) => card.id === id)?.dropped !== undefined)
        throw Error("It was dropped before its agent started.")
      return launch(request, context)
    })
    .catch((error: unknown) => ({
      error: error instanceof Error ? error.message : "Could not start agent.",
      status: "failed" as const,
      id: "",
    }))
  const recorded = await transact(ctx, repo, async (db) => {
    const claim = db.claims[id],
      card = db.cards.find((c) => c.id === id)
    if (!card || claim?.key !== request.idempotencyKey) return
    const live = runOf(ctx, claim)
    if (outcome.status === "failed" && (!live || live.status === "failed")) {
      claim.attempted = false
      fail(ctx, db, card, Error(outcome.error || "Planner failed. Check the agent and retry."))
      return
    }
    const does = card.stage === "plan" ? ["Planning", "planning"] : ["Building", "building"]
    claim.run = live?.id ?? outcome.id
    card.state = "active"
    card.status = does[0]
    record(db, card.agent, `Started ${does[1]} ${card.id}`, ctx.clock.now(), card)
    return card
  })
  if (!recorded.ok) throw Error(recorded.error.message)
  // Dropped while its agent came up: the drop itself found no session to stop yet.
  if (recorded.data && !counts(recorded.data)) await stopDropped(ctx, repo, recorded.data)
}

/** A start that failed while its run came up after all, or whose end nobody saw: then it may be retried. */
function recoverFailedStart(ctx: Ctx, db: Ledger, card: BoardCard) {
  const claim = db.claims[card.id]
  // A dropped one the server stopped in does not go on, so it is settled here as well.
  const stopped =
    card.state === "failed" || (card.state === "scheduled" && card.dropped !== undefined)
  if (!stopped || !claim?.attempted || claim.machine) return
  const run = runOf(ctx, claim)
  if (run && ["running", ...COMING].includes(run.status)) {
    claim.run = run.id
    card.state = "active"
    delete card.error
    record(db, "QualityLayer", `Recovered ${card.id}`, ctx.clock.now(), card)
  } else {
    claim.attempted = false
    fail(ctx, db, card, Error(run?.error || card.error || "Check the agent and retry."))
  }
}

/** Bring every card up to date and return the ones whose workflow is missing. */
async function refreshCards(ctx: Ctx, repo: RepoRef, db: Ledger) {
  const missing = new Set<string>()
  for (const card of db.cards) {
    recoverFailedStart(ctx, db, card)
    releaseDropped(db, card, ctx.clock.now())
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
  await queueApproved(ctx, repo, db)
  let waiting = false
  const waits = (card: BoardCard, words: string) => {
    waiting = true
    if (card.status === words) return
    card.status = words
    record(db, "QualityLayer", `${card.id} · ${words}`, ctx.clock.now(), card)
  }
  const candidates = await eligiblePerMachine(ctx, repo, db, {
    missing,
    waits,
    localAgents: agents,
  })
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
      const claim = db.claims[card.id]
      if (claim) claim.attempted = false
      fail(ctx, db, card, e)
    }
  }
  return { locals, remotes, waiting }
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
  const { locals, remotes, waiting } = pass.data
  const remoteStarts = remote ? await claimRemoteCandidates(ctx, repo, remote, remotes) : []
  // Launch all local & remote starts concurrently across distinct machines!
  const [, followUps] = await Promise.all([
    Promise.all(locals.map((s) => launchLocal(ctx, repo, s, launch))),
    Promise.all(
      remoteStarts.map(async (s) => !!remote && (await launchRemote(ctx, repo, s, remote))),
    ),
  ])
  return { pendingRemote: reconciling || waiting || followUps.includes(true) }
}
