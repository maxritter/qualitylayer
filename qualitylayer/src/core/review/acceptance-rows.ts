// The Plan's acceptance steps as rows, grouped under the Done means points they prove.

import { type ProofList, type ProofStep, stepsOfPoint } from "../docs/acceptance.ts"
import type {
  AcceptancePointRow,
  AcceptanceRow,
  EvidenceMode,
  EvidenceRun,
} from "./screen-evidence.ts"

export type StepProjection = Pick<AcceptanceRow, "evidence" | "mode" | "run" | "check" | "by"> & {
  step: ProofStep
}

export function projectAcceptance(
  list: ProofList,
  resolved: StepProjection[],
): { steps: AcceptanceRow[]; points?: AcceptancePointRow[] } {
  const steps = resolved.map(
    ({ step, evidence, mode, run, check, by }): AcceptanceRow => ({
      id: step.id,
      n: step.n,
      text: step.text,
      action: step.action,
      expected: step.expected,
      ...(step.before !== "" ? { before: step.before } : {}),
      evidence,
      ...(mode !== undefined ? { mode } : {}),
      ...(run !== undefined ? { run } : {}),
      ...(check !== undefined ? { check } : {}),
      ...(by !== undefined ? { by } : {}),
    }),
  )
  return {
    steps,
    points: list.points.map((point) => ({
      n: point.n,
      text: point.text,
      steps: stepsOfPoint(list, point.n).flatMap((step) => {
        const row = steps.find((r) => r.id === step.id)
        return row === undefined ? [] : [row]
      }),
      ...(point.promised.length > 0 ? { promised: point.promised } : {}),
    })),
  }
}

/**
 * The Plan's steps as rows, each with the files `evidenceOf` gives it, grouped under the Done means
 * point each proves (a step that proves two shows under both), each step's action and what passes
 * kept apart.
 */
export function acceptanceRows(
  list: ProofList,
  evidenceOf: (step: ProofStep) => AcceptanceRow["evidence"],
  modeOf: (step: ProofStep) => EvidenceMode | undefined = () => undefined,
  runOf: (step: ProofStep) => string | undefined = () => undefined,
): { steps: AcceptanceRow[]; points?: AcceptancePointRow[] } {
  const resolved = list.steps.map((step) => ({
    step,
    evidence: evidenceOf(step),
    mode: modeOf(step),
    run: runOf(step),
  }))
  return projectAcceptance(list, resolved)
}

/** The pictures and outputs a run recorded for a step. */
export const recordedFiles = (
  run: EvidenceRun | undefined,
  step: ProofStep,
): AcceptanceRow["evidence"] =>
  (run?.records ?? []).flatMap((row) =>
    row.step === step.id && row.file !== null ? [{ file: row.file, kind: row.kind }] : [],
  )
