// The rows of "How it was proven": a Done means point each, with what the records say came of it. The
// agent never writes one.

import type { Ctx } from "../../ctx.ts"
import { proofOf } from "../acceptance.ts"
import { readAttestations } from "../attestations.ts"
import { readableIteration, readBuildRecord } from "../docs/build-log.ts"
import { withoutPromise } from "../docs/proof-kind.ts"
import type { ProofPoint, ProofStep } from "../docs/proof-list.ts"
import type { ProofRow as RecordedRow } from "../pages/render-types.ts"
import { collectProofRows } from "../pages/state-verify.ts"
import { otherwiseWords, RESULT_WORDS, stepRan } from "../proof-words.ts"
import type { AcceptanceAsRun, AcceptanceRow } from "../review/screen-evidence.ts"
import { acceptanceAsRun } from "../review/screens-acceptance.ts"
import { proofByChecks } from "../step-proof.ts"
import type { Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import { resultState } from "./result-state.ts"
import type { ProofRow, ProofRowStep } from "./types.ts"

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
      point: point.n,
      title: point.text,
      how: withoutPromise(point.how),
      state,
      words: RESULT_WORDS[state],
      ...(otherwise === null ? {} : { otherwise }),
      evidence: [...files.values()],
      ...withSteps(ran?.steps.map(ranStep) ?? point.steps.map(agreedStep)),
    }
  })
}

/** The rows of a checked change. A task without Done means points has none, nor one no reviewer ruled on yet. */
export async function proofRows(ctx: Ctx, task: Task): Promise<ProofRow[]> {
  const { points } = await proofOf(ctx, task)
  if (points.length === 0) return []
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
  // The reviewer that is due has not ruled yet: "0 of 8 proven" would hide the passes on record.
  if (!settled && recorded.length === 0) return []
  return resultRows(points, recorded, acceptance, settled)
}
