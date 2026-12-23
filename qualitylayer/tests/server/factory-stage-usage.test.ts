import { expect, test } from "bun:test"
import type { LedgerCall } from "../../src/core/cost/ledger.ts"
import type { StageAttemptRecord } from "../../src/factory-contracts.ts"
import { stageUsage } from "../../src/server/factory-stage-usage.ts"

const MIN = 60_000
const attempt = (stageId: string, from: number, to: number | null) =>
  ({
    stageId,
    gates: [] as StageAttemptRecord["gates"],
    startedAt: from * MIN,
    endedAt: to === null ? null : to * MIN,
    durationMs: to === null ? null : (to - from) * MIN,
  }) as StageAttemptRecord
const call = (at: number, tokens: number) =>
  ({
    at: at * MIN,
    input: tokens,
    output: 1,
    cacheRead: 2,
    cacheWrite: 3,
  }) as unknown as LedgerCall

test("a stage's time is the agents' own, without the wait for the person", () => {
  // The Plan was ready after four minutes and waited an hour for its approval.
  const usage = stageUsage([attempt("plan", 0, 64)], [call(0, 10), call(2, 10), call(4, 10)])
  expect(usage).toEqual({ plan: { ms: 4 * MIN, tokens: 48 } })
})

test("a stage of commands keeps its recorded time, and a second visit adds to the first", () => {
  const usage = stageUsage(
    [
      attempt("implement", 0, 10),
      attempt("checks", 10, 12),
      attempt("implement", 12, 15),
      attempt("checks", 15, 16),
    ],
    [call(1, 10), call(3, 10), call(13, 10), call(14, 10)],
  )
  expect(usage).toEqual({
    implement: { ms: 3 * MIN, tokens: 64 },
    checks: { ms: 3 * MIN, tokens: 0 },
  })
})

test("a stage that is still running has no figure yet", () => {
  const usage = stageUsage(
    [attempt("plan", 0, 2), attempt("implement", 2, null)],
    [call(3, 10), call(5, 10)],
  )
  expect(Object.keys(usage)).toEqual(["plan"])
})

test("one agent call records tokens without charging the approval wait", () => {
  expect(stageUsage([attempt("plan", 0, 61)], [call(1, 10)])).toEqual({
    plan: { ms: 0, tokens: 16 },
  })
})

test("an approval without ledger entries supplies no working time", () => {
  const plan = attempt("plan", 0, 61)
  plan.gates = [
    { gateId: "plan", kind: "approve", state: "approved", revisionDigest: "v1", decidedBy: "app" },
  ]
  expect(stageUsage([plan], [])).toEqual({ plan: { ms: 0, tokens: 0 } })
})
