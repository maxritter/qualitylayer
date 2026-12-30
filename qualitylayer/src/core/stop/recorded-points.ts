// Until version 17: what 16.0's records say of a Done means point, whose Plan names steps under each.

import type { Ctx } from "../../ctx.ts"
import { proofOf } from "../acceptance.ts"
import { readAttestations } from "../attestations.ts"
import { readableIteration, readBuildRecord } from "../docs/build-log.ts"
import type { ProofPoint } from "../docs/proof-list.ts"
import { readReviews } from "../done/reviews.ts"
import { readPointRuns } from "../done/runs.ts"
import { roundVerdicts } from "../recheck.ts"
import { withPointVerdicts } from "../said.ts"
import { checkedPointWords, proofByChecks } from "../step-proof.ts"
import type { Task } from "../task/store.ts"
import { provenHere } from "../verification.ts"

export type RecordedStatus =
  | "passed"
  | "failed"
  | "missing"
  | "yours to confirm"
  | "confirmed by you"
  | "checking"

const STATUS = { PASS: "passed", FAIL: "failed", MISSING: "missing" } as const

/** Whether 16.0's records are the last word: nothing `done` recorded stands beside them yet. */
export async function checkedBefore(ctx: Ctx, task: Task): Promise<boolean> {
  const [runs, reviews, passed] = await Promise.all([
    readPointRuns(ctx, task),
    readReviews(ctx, task),
    provenHere(ctx, task),
  ])
  return runs.length + reviews.length === 0 && !passed
}

/** Each point's status by its number; empty while no reviewer ruled and no check proves anything. */
export async function recordedPoints(
  ctx: Ctx,
  task: Task,
  points: readonly ProofPoint[],
  settled: boolean,
): Promise<Map<number, RecordedStatus>> {
  const attested = new Set((await readAttestations(ctx, task)).map(({ item }) => item))
  const theirs = (n: number): RecordedStatus =>
    attested.has(`done:${n}`) ? "confirmed by you" : "yours to confirm"
  const byChecks = await proofByChecks(ctx, task)
  if (byChecks !== null)
    return new Map(
      points.map(({ n }) => [
        n,
        checkedPointWords(byChecks, n) !== null
          ? "passed"
          : byChecks.yours.includes(n)
            ? theirs(n)
            : "checking",
      ]),
    )
  const last = readableIteration(await readBuildRecord(ctx, task), task, settled)
  if (last === null) return new Map()
  const verdicts = withPointVerdicts(await proofOf(ctx, task), await roundVerdicts(ctx, task, last))
  return new Map(
    points.map(({ n }) => {
      const said = verdicts.find(({ kind, subject }) => kind === "done" && subject === String(n))
      if (said === undefined) return [n, "checking"]
      const { verdict } = said
      return [n, verdict === "USER" || verdict === "NOTE" ? theirs(n) : STATUS[verdict]]
    }),
  )
}
