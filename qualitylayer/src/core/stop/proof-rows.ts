// The rows of "How it was proven": a Done means point each, with what the records say came of it. The
// agent never writes one.

import type { Ctx } from "../../ctx.ts"
import { proofOf } from "../acceptance.ts"
import { readAttestations } from "../attestations.ts"
import { withoutPromise } from "../docs/proof-kind.ts"
import type { ProofPoint, ProofStep } from "../docs/proof-list.ts"
import { type PointState, pointStates } from "../done/points.ts"
import { otherwiseWords, PROVEN_EARLIER, RESULT_WORDS, stepRan } from "../proof-words.ts"
import type { AcceptanceAsRun, AcceptanceRow } from "../review/screen-evidence.ts"
import { acceptanceAsRun } from "../review/screens-acceptance.ts"
import { readSession, type Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import { recheckRuns } from "./page-due.ts"
import { behindWords, evidenceOf, proofBehind } from "./point-words.ts"
import { checkedBefore, type RecordedStatus, recordedPoints } from "./recorded-points.ts"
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
  recorded: ReadonlyMap<number, RecordedStatus>,
  acceptance: AcceptanceAsRun,
  settled: boolean,
): ProofRow[] {
  return points.map((point) => {
    const state = resultState(recorded.get(point.n) ?? "checking", settled)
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

/** Where a point stands, what proves it and what the word beside it leaves out. */
function standing(found: PointState, settled: boolean) {
  const { state, left } = found
  const proof = proofBehind(found)
  const unproven = state === "shown" || state === "not-shown"
  const open = settled || left !== undefined ? "not-shown" : "checking"
  return { state: unproven ? open : state, proof, otherwise: behindWords(found, proof) } as const
}

const CONFIRMED = { state: "confirmed", proof: { by: "person" }, otherwise: undefined } as const

/** The rows of a Plan whose Done means are plain sentences. */
async function pointRows(ctx: Ctx, task: Task): Promise<ProofRow[]> {
  const [states, attestations, verifying] = await Promise.all([
    pointStates(ctx, task),
    readAttestations(ctx, task),
    readVerifyMode(ctx, task),
  ])
  // A change that only moved since its checks is being checked again while an agent works on it.
  const rests =
    verifying === "rechecking" && !(await recheckRuns(ctx, task, await readSession(ctx, task)))
  const settled = task.stage === "shipped" || verifying === "yours" || rests
  const confirmed = new Set(attestations.map(({ item }) => item))
  return states.map((found) => {
    const { point } = found
    const { state, proof, otherwise } = confirmed.has(`done:${point.n}`)
      ? CONFIRMED
      : standing(found, settled)
    const ruled = found.proof.find((each) => each.by === "reviewer")
    return {
      point: point.n,
      title: point.outcome,
      how: point.how,
      state,
      words:
        found.state === "proven" && proof !== undefined && "old" in proof
          ? PROVEN_EARLIER
          : RESULT_WORDS[state],
      ...(proof === undefined ? {} : { proof }),
      ...(otherwise === undefined ? {} : { otherwise }),
      ...(ruled === undefined ? {} : { said: ruled.text }),
      evidence: evidenceOf(found.proof),
    }
  })
}

/** The rows of a checked change. A task without Done means points has none, nor one no reviewer ruled on yet. */
export async function proofRows(ctx: Ctx, task: Task): Promise<ProofRow[]> {
  const { points } = await proofOf(ctx, task)
  // Until version 17: a Plan of 16.0 names steps under each point, which 16.0 proved one by one.
  const earlier = points.some(({ steps }) => steps.length > 0) && (await checkedBefore(ctx, task))
  if (!earlier) return pointRows(ctx, task)
  const verifying = await readVerifyMode(ctx, task)
  // Verify turned to the person, or the task ended: nothing is still being checked.
  const settled = task.stage === "shipped" || verifying === "yours"
  const recorded = await recordedPoints(ctx, task, points, settled)
  // The reviewer that is due has not ruled yet: "0 of 8 proven" would hide the passes on record.
  if (!settled && recorded.size === 0) return []
  return resultRows(points, recorded, await acceptanceAsRun(ctx, task), settled)
}
