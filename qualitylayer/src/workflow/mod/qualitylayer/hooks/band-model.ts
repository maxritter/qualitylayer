// @ts-nocheck: typed by Claude Code's own declarations; `claude plugin validate` and `claude plugin test` check it.
import type { Snapshot } from '../types'

/** The step the track stands on (a custom factory's own stage by its name); a shipped task stands on Verify. */
const stepOf = (snap: Snapshot): string => (snap.task.stage === 'shipped' ? 'verify' : snap.task.stage)
export const stageLabel = (snap: Snapshot): string => {
  const track = snap.track ?? []
  return (track.find(one => one.state === 'now') ?? track.find(one => one.id === stepOf(snap)))?.label ?? snap.task.stage
}

/** What the open gate asks, in the step line's words. */
export const gateWords = (snap: Snapshot): string =>
  snap.gate?.target === 'final' ? 'Waits for your review' : 'Waits for your approval'

/** A pending approval becomes a human action only when the CLI records the person's turn. */
export const gateReady = (snap: Snapshot): boolean =>
  snap.gate !== null &&
  (snap.waiting_on === undefined || (snap.waiting_on.kind === 'person' && ['plan_approval', 'final_review'].includes(snap.waiting_on.reason)))

export const planReviewWords = (snap: Snapshot): string | null => {
  if (snap.task.stage !== 'plan' || snap.waiting_on?.kind !== 'agent' || snap.waiting_on.reason !== 'review') return null
  return snap.review?.state === 'running' ? 'Reviewing Plan' : snap.review?.state === 'done' ? 'Updating Plan' : 'Review paused'
}

/** What a gate that opened is called in a toast: the step's words, never a file name. */
export const waitingWords = (snap: Snapshot): string =>
  snap.gate?.target === 'final'
    ? 'the change waits for your review'
    : /^\d{2}-plan\.md$/.test(snap.gate?.target ?? '')
      ? 'the Plan waits for your approval'
      : 'a review waits for you'
