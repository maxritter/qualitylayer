// What stands under a stop's page: the rows of proof and the facts that qualify them. The App, every
// exported page, the pull request and 03-verify.md read them here, together, so none can show the
// ticks without the code that moved or the checks that did not run.

import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { readReviewRecord } from "../review/review-only-store.ts"
import type { ClosingPass } from "../ship/closing-pass.ts"
import type { Task } from "../task/store.ts"
import { reviewFacts, stopFacts } from "./facts.ts"
import { proofRows } from "./proof-rows.ts"
import type { ProofMode } from "./proof-section.ts"
import { type Stop, taskStops } from "./stops.ts"
import type { ProofRow, StopFacts } from "./types.ts"

export type StopProof = { mode: ProofMode; rows: ProofRow[]; facts: StopFacts | null }

/** Whether a stop's rows say what will prove each result or what came of it. */
export const proofMode = (task: Pick<Task, "stage">, stop: Stop): ProofMode =>
  stop.built && (task.stage === "verify" || task.stage === "shipped") ? "result" : "planned"

type Known = {
  /** The task's factory run, where the caller read it already. */
  run?: ResolvedFactoryRun | null
  /** The pass as the approval being recorded reads it, before its record is there to read. */
  closing?: ClosingPass | undefined
}

export async function stopProof(
  ctx: Ctx,
  task: Task,
  stop: Stop,
  known: Known = {},
): Promise<StopProof> {
  const mode = proofMode(task, stop)
  if (task.type === "review") {
    const record = await readReviewRecord(ctx, task)
    return { mode, rows: [], facts: record === null ? null : reviewFacts(record) }
  }
  const run = known.run === undefined ? (await taskStops(ctx, task)).run : known.run
  const rows = stop.planned ? await proofRows(ctx, task, mode) : []
  const facts = await stopFacts(ctx, task, { stop, run, proof: rows, closing: known.closing })
  return { mode, rows, facts }
}
