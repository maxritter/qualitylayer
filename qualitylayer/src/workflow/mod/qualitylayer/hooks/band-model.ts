// @ts-nocheck: typed by Claude Code's own declarations; `claude plugin validate` and `claude plugin test` check it.
import type { Snapshot } from '../types'

export const QUALITY: Record<string, string> = {
  security: 'Security review',
}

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

/**
 * The build's place: how many slices are finished, as the App's Implement page counts them ("2 of 10
 * slices"), then the task in work in the report's own words ("task 4 of 7 (T13)").
 */
export const buildPlace = (snap: Snapshot): string => {
  const slices = snap.build?.slices ?? []
  const words = snap.progress?.words
  if (slices.length === 0) return words?.place ?? 'slice 0 of 0'
  const finished = slices.filter(s => s.total > 0 && s.done >= s.total).length
  const task = words?.place.split(' · ').slice(1).join(' · ') ?? ''
  const count = `${finished} of ${slices.length} slices`
  return task === '' ? count : `${count} · ${task}`
}

/** Every task of the build: how many are done, of how many. */
export const buildCount = (snap: Snapshot): { done: number; total: number } => {
  const slices = snap.build?.slices ?? []
  return { done: slices.reduce((sum, s) => sum + s.done, 0), total: slices.reduce((sum, s) => sum + s.total, 0) }
}

/** What a gate that opened is called in a toast: the step's words, never a file name. */
export const waitingWords = (snap: Snapshot): string =>
  snap.gate?.target === 'final'
    ? 'the change waits for your review'
    : /^\d{2}-plan\.md$/.test(snap.gate?.target ?? '')
      ? 'the Plan waits for your approval'
      : 'a review waits for you'
