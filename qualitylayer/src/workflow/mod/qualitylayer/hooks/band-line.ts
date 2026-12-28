// @ts-nocheck: typed by Claude Code's own declarations; `claude plugin validate` and `claude plugin test` check it.
import type { Snapshot } from '../types'
import type { Turn } from './palette'
import { buildPlace, gateReady, gateWords, planReviewWords } from './band-model'

/** The band's line: what it always says, what may give way in a narrow band, and whose turn it is. */
export type BandLine = { text: string; extras: string[]; turn: Turn }

/** From Implement until the final review the build asks nothing: a question shown there is a stale one. */
export const building = (snap: Snapshot): boolean => snap.task.stage === 'implement' || snap.task.stage === 'verify'

/** How many items wait for the person, once the status report says. */
const openItemsOf = (snap: Snapshot): number | null => {
  const count = snap.open_items ?? snap.task.openItems
  return typeof count === 'number' ? count : null
}

/** What waits for the person, in the step line's words. */
const needsYou = (snap: Snapshot): string | null => {
  if (snap.needs_you == null) return null
  const items = openItemsOf(snap)
  if (items !== null && items > 0) return `${items} ${items === 1 ? 'item needs' : 'items need'} you`
  if (gateReady(snap)) return gateWords(snap)
  return snap.needs_you.words
}

const makeBandLine = (parts: string[], turn: Turn, extras: string[] = []): BandLine => ({
  text: parts.filter(part => part !== '').join(' · '),
  extras,
  turn,
})

const needsBandLine = (snap: Snapshot): BandLine | null => {
  const yours = snap.needs_you != null
  if (yours && typeof snap.question === 'string' && snap.question !== '' && !building(snap)) {
    const where = snap.asked_in === 'app' ? 'answer in the App' : 'the agent asks next'
    return makeBandLine([`${where}: ${snap.question}`], 'you')
  }
  const needs = snap.needs ?? []
  const waitsFor = needs.find(need => need.waiting)
  const need = needs[0]
  if (yours && waitsFor !== undefined) return makeBandLine([`the build waits for you: ${waitsFor.what}`], 'you')
  if (yours && need !== undefined) return makeBandLine([`needs you: ${need.what} (${need.for})`, 'the build goes on'], 'you')
  if (need !== undefined) return makeBandLine([`kept for your review: ${need.what} (${need.for})`, 'the build goes on'], null)
  const waiting = needsYou(snap)
  return waiting !== null ? makeBandLine([waiting], 'you') : null
}

const workBandLine = (snap: Snapshot): BandLine => {
  const reviewing = planReviewWords(snap)
  if (reviewing !== null) return makeBandLine([reviewing], 'agents')
  const refusal = snap.refusal
  if (refusal != null) {
    const errors = refusal.errors ?? 1
    return makeBandLine([`working: fixing ${errors} validation ${errors === 1 ? 'error' : 'errors'}`], 'agents')
  }
  if (snap.task.stage === 'implement') {
    const hasSlices = (snap.build?.slices.length ?? 0) > 0
    return makeBandLine([!hasSlices && snap.progress == null ? 'Agents are building' : buildPlace(snap)], 'agents')
  }
  return snap.task.stage === 'verify' ? makeBandLine(['Agents are checking'], 'agents') : makeBandLine([], null)
}

/** The request or build's place, separate from the task and its current step. */
export const bandLine = (snap: Snapshot): BandLine => needsBandLine(snap) ?? workBandLine(snap)
