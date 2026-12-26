// What kinds of proof a Done means step has, and where they differ from what the Plan promised.

import type { ProofKind } from "./docs/proof-kind.ts"
import type {
  AcceptanceAsRun,
  AcceptancePointRow,
  AcceptanceRow,
} from "./review/screen-evidence.ts"

/** Whether something proves this step: the run that passed, a reviewer, the person or a green check. */
export const stepProven = (
  acceptance: Pick<AcceptanceAsRun, "mode" | "judged">,
  step: Pick<AcceptanceRow, "check" | "by">,
): boolean =>
  acceptance.mode !== null ||
  acceptance.judged === true ||
  step.check !== undefined ||
  step.by !== undefined

/** Whether something proves each of these steps; none proves nothing. */
export const stepsProven = (
  acceptance: Pick<AcceptanceAsRun, "mode" | "judged">,
  steps: readonly AcceptanceRow[],
): boolean => steps.length > 0 && steps.every((step) => stepProven(acceptance, step))

/** What proved the steps, by kind; none while one is open, or where a verdict cites no file. */
function provenKinds(
  acceptance: Pick<AcceptanceAsRun, "mode" | "judged">,
  steps: readonly AcceptanceRow[],
): ProofKind[] {
  if (!stepsProven(acceptance, steps)) return []
  const kinds = steps.flatMap((step): ProofKind[] => [
    ...step.evidence.map((item) => (item.kind === "picture" ? "screenshot" : "test") as ProofKind),
    ...(step.check === undefined ? [] : ["test" as const]),
    ...(step.by === "person" ? ["you" as const] : []),
  ])
  return [...new Set(kinds)]
}

/** What proved the point and the promised kinds it did without; null when proven as the Plan promised. */
export function provenOtherwise(
  acceptance: Pick<AcceptanceAsRun, "mode" | "judged">,
  point: AcceptancePointRow,
): { got: ProofKind[]; missed: ProofKind[] } | null {
  const got = provenKinds(acceptance, point.steps)
  const missed = (point.promised ?? []).filter((kind) => !got.includes(kind))
  return got.length > 0 && missed.length > 0 ? { got, missed } : null
}

const KIND_WORDS: Record<ProofKind, string> = {
  test: "a test",
  screenshot: "a screenshot",
  you: "you",
}

export const kindWords = (kinds: readonly ProofKind[]): string =>
  kinds.map((kind) => KIND_WORDS[kind]).join(" and ")

/** "Proven by a test instead of a screenshot." with the recorded reason; null when proven as promised. */
export function otherwiseWords(
  acceptance: Pick<AcceptanceAsRun, "mode" | "judged">,
  point: AcceptancePointRow,
): string | null {
  const otherwise = provenOtherwise(acceptance, point)
  if (otherwise === null) return null
  const said = `Proven by ${kindWords(otherwise.got)} instead of ${kindWords(otherwise.missed)}.`
  return point.instead === undefined ? said : `${said} ${point.instead}`
}
