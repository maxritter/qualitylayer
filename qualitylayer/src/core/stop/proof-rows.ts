// The rows of "How we prove it": a Done means point each, from the Plan's agreement and, once the
// change is checked, from the records. The agent never writes one.

import type { Ctx } from "../../ctx.ts"
import { proofOf } from "../acceptance.ts"
import { readAttestations } from "../attestations.ts"
import { readableIteration, readBuildRecord } from "../docs/build-log.ts"
import { promisedLabel, withoutPromise } from "../docs/proof-kind.ts"
import type { ProofPoint, ProofStep } from "../docs/proof-list.ts"
import type { ProofRow as RecordedRow } from "../pages/render-types.ts"
import { collectProofRows } from "../pages/state-verify.ts"
import { otherwiseWords, RESULT_WORDS, stepRan } from "../proof-words.ts"
import type { AcceptanceAsRun, AcceptanceRow } from "../review/screen-evidence.ts"
import { acceptanceAsRun } from "../review/screens-acceptance.ts"
import { proofByChecks } from "../step-proof.ts"
import type { Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import type { ProofMode } from "./proof-section.ts"
import { resultState } from "./result-state.ts"
import type { ProofRow, ProofRowStep } from "./types.ts"

const agreed = (point: ProofPoint) => ({
  point: point.n,
  title: point.text,
  how: withoutPromise(point.how),
  label: promisedLabel(point.how),
})

const agreedStep = ({
  id,
  text,
  action = text,
  expected = "",
  before,
}: ProofStep | AcceptanceRow): ProofRowStep => ({
  id,
  action,
  expected,
  ...(before ? { before } : {}),
  evidence: [],
})

const ranStep = (step: AcceptanceRow): ProofRowStep => {
  const ran = stepRan(step)
  return { ...agreedStep(step), ...(ran === null ? {} : { ran }), evidence: step.evidence }
}

const withSteps = (steps: ProofRowStep[]) => (steps.length === 0 ? {} : { steps })

export const plannedRows = (points: readonly ProofPoint[]): ProofRow[] =>
  points.map((point) => ({
    ...agreed(point),
    state: "planned",
    words: RESULT_WORDS.planned,
    evidence: [],
    ...withSteps(point.steps.map(agreedStep)),
  }))

/** Each point with what the records say of it: its state, how it was proven and the files that show it. */
export function resultRows(
  points: readonly ProofPoint[],
  recorded: readonly Pick<RecordedRow, "n" | "status">[],
  acceptance: AcceptanceAsRun,
  settled: boolean,
): ProofRow[] {
  return points.map((point) => {
    const status = recorded.find((row) => row.n === point.n)?.status ?? "checking"
    const state = resultState(status, settled)
    const ran = acceptance.points?.find((each) => each.n === point.n)
    const proven = state === "proven" || state === "confirmed"
    const otherwise = proven && ran !== undefined ? otherwiseWords(acceptance, ran) : null
    const files = new Map(ran?.steps.flatMap((step) => step.evidence).map((e) => [e.file, e]))
    return {
      ...agreed(point),
      state,
      words: RESULT_WORDS[state],
      ...(otherwise === null ? {} : { otherwise }),
      evidence: [...files.values()],
      ...withSteps(ran?.steps.map(ranStep) ?? point.steps.map(agreedStep)),
    }
  })
}

/** The rows of a stop's page. A task without Done means points has none. */
export async function proofRows(ctx: Ctx, task: Task, mode: ProofMode): Promise<ProofRow[]> {
  const { points } = await proofOf(ctx, task)
  if (points.length === 0) return []
  if (mode === "planned") return plannedRows(points)
  const [record, attestations, byChecks, acceptance, verifying] = await Promise.all([
    readBuildRecord(ctx, task),
    readAttestations(ctx, task),
    proofByChecks(ctx, task),
    acceptanceAsRun(ctx, task),
    readVerifyMode(ctx, task),
  ])
  // Verify turned to the person, or the task ended: nothing is still being checked.
  const settled = task.stage === "shipped" || verifying === "yours"
  const recorded = await collectProofRows(ctx, task, {
    done: points.map(({ n, text, how }) => ({ n, outcome: text, how })),
    last: readableIteration(record, task, settled) ?? undefined,
    attestations,
    byChecks,
  })
  return resultRows(points, recorded, acceptance, settled)
}
