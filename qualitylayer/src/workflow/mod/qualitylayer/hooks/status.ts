// @ts-nocheck: typed by Claude Code's own declarations; `claude plugin validate` and `claude plugin test` check it.
import type { Snapshot } from '../types'
import { gateReady, waitingWords } from './band-model'

/** The status reads: one at a time, and the session whose last read answered. */
export type ReadControl = { refreshing: boolean; lastGoodSession: string | null }

const isObj = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object'

const validTaskShape = (task: any): boolean =>
  [task?.id, task?.title, task?.stage].every(v => typeof v === 'string')

const validReportCollections = (report: any): boolean =>
  [report.track, report.helpers].every(Array.isArray)

const validReportOptionals = (report: any): boolean =>
  (report.gate == null || typeof report.gate?.target === 'string') &&
  (report.doing == null || typeof report.doing === 'string')

/** Reject a payload its band or pane cannot read. */
const validReport = (report: any): boolean => {
  if (!isObj(report) || Array.isArray(report) || report.ok === false) return false
  if (report.task === null || (report.ok === true && report.task === undefined)) return true
  return [validTaskShape(report.task), validReportCollections(report), validReportOptionals(report)].every(Boolean)
}

/** Why the call failed in the CLI's own words, or its exit code when it gave none. */
export function failureWords(run: { exitCode: number; stdout?: string }): string {
  try {
    const message = JSON.parse(run.stdout ?? '')?.error?.message
    if (typeof message === 'string') return message
  } catch {
    // It said nothing that can be read.
  }
  return `exit ${run.exitCode}`
}

export function parseStatusReport(stdout: string): Snapshot | null {
  let report: (Snapshot & { task: Snapshot['task'] | null }) | null
  try {
    report = JSON.parse(stdout)
  } catch {
    throw new Error('answered something else than JSON')
  }
  if (!validReport(report)) throw new Error('answered an invalid report')
  if (report === null || report.task == null) return null
  return {
    ...report,
    gate: report.gate ?? null,
    review: report.review ?? null,
    question: report.question ?? null,
    need: report.need ?? null,
  } as Snapshot
}

/** The toast for an approval that now waits for the person; null when none newly does. */
export function gateToast(before: Snapshot | null, next: Snapshot): string | null {
  const gateChanged = before === null || !gateReady(before) || next.gate?.target !== before.gate?.target
  if (!gateReady(next) || !gateChanged) return null
  return `QualityLayer: ${waitingWords(next)}${next.task.approvals === 'terminal' ? '' : ' in the App'}`
}
