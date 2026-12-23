import type { RepoRef } from "../paths.ts"
import type { RemoteStatusSnapshot } from "./remote-status.ts"
import { type Claim, type Ledger, record } from "./store.ts"
import type { BoardCard } from "./types.ts"

export type RemoteDispatchOutcome =
  | { status: "pending"; key: string }
  | {
      status: "started"
      key: string
      repoId: string
      task: string
      checkout: string
      branch: string
      worktreePath?: string
      runId?: string
    }
  | { status: "failed"; key: string; error: string }
  | { status: "unknown"; error: string }

export type RemoteTargetReady = {
  connected: boolean
  apiVersion?: number
  agents?: string[]
  checkout?: string
  defaultBranch?: string
  branches?: string[]
  error?: string
}

export type RemoteBoardBridge = {
  preflight(machineId: string, repo: RepoRef, card: BoardCard): Promise<RemoteTargetReady>
  dispatch(
    machineId: string,
    payload: {
      idempotencyKey: string
      checkout: string
      branch: string
      agent: string
      cardId: string
      title: string
      contextMarkdown: string
      from?: string
    },
  ): Promise<RemoteDispatchOutcome>
  lookup(machineId: string, key: string): Promise<RemoteDispatchOutcome | null>
  status(machineId: string, task: string): Promise<RemoteStatusSnapshot | null>
}

export function bindStartedRemote(
  { db, card, claim, now }: { db: Ledger; card: BoardCard; claim: Claim; now: number },
  outcome: Extract<RemoteDispatchOutcome, { status: "started" }>,
  actor: string,
  verb: string,
) {
  claim.run = outcome.runId
  claim.attempted = false
  card.task = outcome.task
  card.remote = {
    machine: claim.machine ?? card.machine ?? "",
    task: outcome.task,
    repoId: outcome.repoId,
    checkout: outcome.checkout,
    branch: outcome.branch,
    ...(outcome.worktreePath ? { worktreePath: outcome.worktreePath } : {}),
    lastSyncedAt: now,
  }
  card.state = "active"
  card.stage = "plan"
  card.status = "Planning"
  delete card.error
  record(db, actor, `${verb} ${card.id}`, now, card)
}
