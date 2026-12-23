import type { BoardCard } from "./types.ts"

export type RemoteStatusSnapshot = {
  missing: boolean
  stage?: string
  state?: string
  status?: string
  shipped?: string
  shippedAt?: number
  landed?: boolean
  shippedCommit?: string
}

const VALID_CARD_STATES = new Set<BoardCard["state"]>([
  "idea",
  "scheduled",
  "active",
  "needs-you",
  "shipped",
  "archived",
  "failed",
])

/**
 * Apply a status snapshot received from a remote machine to a remote-bound Board card.
 * Preserves local-style guards and records landing/commit facts on `card.remote`.
 */
type Progress = { stage?: string; status?: string; shippedAt?: number; shipped?: string }

export const sameProgress = (card: BoardCard, info: Progress) =>
  info.stage === card.stage &&
  info.status === card.status &&
  info.shippedAt === card.shippedAt &&
  info.shipped === card.shipped

export const revivesFailedPlan = (card: BoardCard, state: string | undefined, stage?: string) =>
  card.state === "failed" && state === "active" && stage === "plan"

export function applyRemoteStatus(
  card: BoardCard,
  info: RemoteStatusSnapshot,
  now: number,
): boolean | "missing" {
  if (!card.remote) return false
  if (info.missing) return "missing"
  const nextState =
    info.state && VALID_CARD_STATES.has(info.state as BoardCard["state"])
      ? (info.state as BoardCard["state"])
      : card.state
  if (revivesFailedPlan(card, nextState, info.stage)) return false
  const nextLanded = info.landed === true ? true : card.remote.landed
  const nextCommit = info.shippedCommit ?? card.remote.shippedCommit
  const unchanged =
    nextState === card.state &&
    sameProgress(card, info) &&
    nextLanded === card.remote.landed &&
    nextCommit === card.remote.shippedCommit
  card.remote.lastSyncedAt = now
  if (unchanged) return false
  delete card.error
  card.state = nextState
  if (info.stage !== undefined) card.stage = info.stage
  if (info.status !== undefined) card.status = info.status
  if (info.shipped) card.shipped = info.shipped
  else delete card.shipped
  if (info.shippedAt !== undefined) card.shippedAt = info.shippedAt
  else delete card.shippedAt
  if (nextLanded !== undefined) {
    card.remote.landed = nextLanded
    if (nextLanded) card.landed = true
  }
  if (nextCommit !== undefined) card.remote.shippedCommit = nextCommit
  return true
}
