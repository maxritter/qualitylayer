// The record a finished check leaves, whatever format its output had.
import type {
  ComponentCheckRecord,
  ComponentResultFormat,
  FindingSeverity,
  ReviewFindingClass,
} from "../../../factory-contracts.ts"
import { sanitizeDiagnosticText } from "./diagnostic-text.ts"

export const MAX_CHECK_FINDINGS = 250

const SEVERITY_RANK: Readonly<Record<FindingSeverity, number>> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
}

export function severityMeetsThreshold(
  severity: FindingSeverity,
  failOn: FindingSeverity,
): boolean {
  return SEVERITY_RANK[severity] >= SEVERITY_RANK[failOn]
}

/** What a record keeps of a long list: the most severe first, so that what failed the check is in it. */
export function keptFindings<T extends { severity: FindingSeverity }>(all: readonly T[]): T[] {
  if (all.length <= MAX_CHECK_FINDINGS) return [...all]
  return all
    .toSorted((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])
    .slice(0, MAX_CHECK_FINDINGS)
}

/** What the record repeats as it was given, and what the output is read with. */
export type ReadCheckOutputInput = Pick<
  ComponentCheckRecord,
  "stepId" | "component" | "componentDigest" | "point" | "exitCode" | "candidateDigest"
> & {
  format: ComponentResultFormat
  output: string
  timedOut: boolean
  outputExceeded: boolean
  elapsedMs: number
  root: string
  defaultClassification: ReviewFindingClass
  failOn: FindingSeverity
}

/** What was read from the output; the rest of the record comes from how the check ran. */
type CheckReading = Pick<ComponentCheckRecord, "outcome" | "summary"> &
  Partial<
    Pick<
      ComponentCheckRecord,
      "reason" | "durationMs" | "findings" | "findingsDropped" | "notChecked" | "inputs"
    >
  >

export function checkRecord(
  input: ReadCheckOutputInput,
  reading: CheckReading,
): ComponentCheckRecord {
  return {
    stepId: input.stepId,
    component: input.component,
    componentDigest: input.componentDigest,
    point: input.point,
    resultFormat: input.format,
    outcome: reading.outcome,
    ...(reading.reason === undefined ? {} : { reason: reading.reason }),
    exitCode: input.exitCode,
    summary: reading.summary,
    durationMs: reading.durationMs ?? Math.max(0, Math.round(input.elapsedMs)),
    findings: reading.findings ?? [],
    findingsDropped: reading.findingsDropped ?? 0,
    notChecked: reading.notChecked ?? [],
    ...(reading.inputs === undefined ? {} : { inputs: reading.inputs }),
    candidateDigest: input.candidateDigest,
  }
}

export function unverifiedRecord(
  input: ReadCheckOutputInput,
  reason: string,
): ComponentCheckRecord {
  return checkRecord(input, {
    outcome: "unverified",
    reason: sanitizeDiagnosticText(reason, 400),
    summary: sanitizeDiagnosticText(reason, 300),
    notChecked: [{ reason: sanitizeDiagnosticText(reason, 200) }],
  })
}

/** The outcome of a check, with the reason when the host did not take it as reported. */
export type Verdict = Pick<ComponentCheckRecord, "outcome" | "reason">

export const exitedWithError = ({ exitCode }: ReadCheckOutputInput): boolean =>
  exitCode !== null && exitCode !== 0
