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
import { hasResults, type Stop, taskStops } from "./stops.ts"
import type { ProofRow, StopFacts } from "./types.ts"

export type StopProof = { rows: ProofRow[]; facts: StopFacts | null }

type Known = {
  /** The task's factory run, where the caller read it already. */
  run?: ResolvedFactoryRun | null
  /** The pass as the approval being recorded reads it, before its record is there to read. */
  closing?: ClosingPass | undefined
}

/** Before the build there are no rows: how each result will be proven stays in the Plan's own file. */
export async function stopProof(
  ctx: Ctx,
  task: Task,
  stop: Stop,
  known: Known = {},
): Promise<StopProof> {
  if (task.type === "review") {
    const record = await readReviewRecord(ctx, task)
    return { rows: [], facts: record === null ? null : reviewFacts(record) }
  }
  const run = known.run === undefined ? (await taskStops(ctx, task)).run : known.run
  const rows = stop.planned && hasResults(task, stop) ? await proofRows(ctx, task) : []
  const facts = await stopFacts(ctx, task, { stop, run, proof: rows, closing: known.closing })
  return { rows, facts }
}
