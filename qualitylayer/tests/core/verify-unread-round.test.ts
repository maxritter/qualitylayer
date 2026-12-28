// Verify's page between a judge writing its round and QualityLayer reading it (v16 task, 21 Dec): the
// unread block showed as a passed review with "0 of 8 Done means", while Fix rounds stayed in work and
// the recheck waited. Until `verify judge` counts a round, the judge is still at work and the fix
// round is over; the last counted round stays the page's result.

import { expect, test } from "bun:test"
import {
  hasUnreadIteration,
  lastCountedIteration,
  readableIteration,
  readBuildRecord,
} from "../../src/core/docs/build-log.ts"
import { formatFixRounds } from "../../src/core/pages/records-format.ts"
import { fixLane, judgeLane } from "../../src/core/pages/records-lanes.ts"
import { recheckStage } from "../../src/core/pages/records-summaries.ts"
import { pageState } from "../../src/core/pages/state.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

const iteration = (n: number, result: "pass" | "fail" | null) => ({
  n,
  result,
  judge: "fresh helper",
  verdicts: [],
  pictures: [],
  tryIt: [],
  line: 0,
})

test("a page reads the last counted round while the agents work in Verify", () => {
  const log = { verification: [iteration(1, "fail"), iteration(2, "pass")] }
  expect(lastCountedIteration(log, 1)?.n).toBe(1)
  expect(hasUnreadIteration(log, 1)).toBe(true)
  expect(hasUnreadIteration(log, 2)).toBe(false)
  // A block still being written (no result yet) is the judge at work too.
  expect(hasUnreadIteration({ verification: [iteration(1, null)] }, 0)).toBe(true)
  expect(readableIteration(log, { stage: "verify", iterations: 1 }, false)?.n).toBe(1)
  // The person's review and an ended Verify read what was recorded.
  expect(readableIteration(log, { stage: "verify", iterations: 1 }, true)?.n).toBe(2)
  expect(readableIteration(log, { stage: "shipped", iterations: 1 }, false)?.n).toBe(2)
})

const judgeInput = {
  withoutJudge: null,
  solo: false,
  judgeWho: "a fresh agent",
  live: true,
  runningHelperIds: [],
  proof: Array.from({ length: 3 }, (_, i) => ({
    n: i + 1,
    outcome: "",
    proof: "",
    picture: null,
    status: "passed" as const,
  })),
  proofJudged: 3,
  proofPassed: 3,
  proofYours: 0,
  reusedReceipts: 0,
}

test("a judge at work shows the lane running, not the last round's result", () => {
  const lane = judgeLane({
    ...judgeInput,
    effective: iteration(1, "fail"),
    judging: true,
    screens: [],
  })
  expect(lane.state).toBe("running")
  expect(lane.result).toBe("")
})

test("a passed round names compared screens only; ones not captured are the agents' to settle", () => {
  const lane = judgeLane({
    ...judgeInput,
    effective: iteration(2, "pass"),
    judging: false,
    screens: ["3 screens not captured"],
  })
  expect(lane).toMatchObject({ state: "done", result: "done · 3 of 3 Done means" })
  const failed = judgeLane({
    ...judgeInput,
    effective: iteration(2, "fail"),
    judging: false,
    proofPassed: 2,
    screens: ["3 screens compared"],
  })
  expect(failed.state).toBe("fail")
  const compared = judgeLane({
    ...judgeInput,
    effective: iteration(2, "pass"),
    judging: false,
    screens: ["3 screens compared"],
  })
  expect(compared.result).toBe("done · 3 of 3 Done means · 3 screens compared")
})

test("a failed round says how many points are proven and which findings it failed on", () => {
  const verdict = (kind: string, subject: string, text: string) => ({
    verdict: "FAIL" as const,
    kind,
    subject,
    text,
    line: 0,
  })
  const onFindings = {
    ...iteration(1, "fail"),
    verdicts: [verdict("review", "", "bug: one"), verdict("review", "", "bug: two")],
  }
  const lane = { ...judgeInput, judging: false, screens: [] }
  expect(judgeLane({ ...lane, effective: onFindings }).result).toBe(
    "failed · 3 of 3 Done means proven · 2 findings",
  )
  const onPoint = { ...iteration(2, "fail"), verdicts: [verdict("acceptance", "A1", "no start")] }
  expect(judgeLane({ ...lane, effective: onPoint, proofPassed: 2 }).result).toBe(
    "failed · 2 of 3 Done means proven",
  )
  const both = { ...iteration(3, "fail"), verdicts: [...onFindings.verdicts, ...onPoint.verdicts] }
  expect(
    recheckStage({
      roundCount: 2,
      reviewing: false,
      effective: both,
      proofCount: 3,
      proofPassed: 2,
      proofJudged: 3,
    }),
  ).toEqual({ state: "fail", result: "2 of 3 Done means proven · 2 findings" })
  expect(formatFixRounds([onFindings, onPoint, both])).toEqual([
    "- Round 1 · 2 findings still open",
    "- Round 2 · 1 point still open",
    "- Round 3 · 1 point and 2 findings still open",
  ])
})

test("the fix round is over once a judge rechecks it", () => {
  const base = {
    roundCount: 1,
    runningHelperIds: [],
    verifyMode: "fixing" as const,
    reviewing: false,
    effective: iteration(1, "fail"),
  }
  expect(fixLane({ ...base, judging: false })).toMatchObject({ state: "running" })
  expect(fixLane({ ...base, judging: true })).toMatchObject({
    state: "done",
    result: "done · 1 round",
  })
})

test("a fix round nobody needed says so, never that it waits", () => {
  const base = {
    roundCount: 0,
    runningHelperIds: [],
    verifyMode: "checking" as const,
    reviewing: false,
    judging: false,
  }
  expect(fixLane({ ...base, effective: null })).toMatchObject({ state: "waiting", result: "" })
  expect(fixLane({ ...base, effective: iteration(1, "pass") })).toMatchObject({
    state: "skipped",
    result: "skipped · not needed",
  })
})

test("a round the judge wrote and QualityLayer has not read is no result on the page yet", async () => {
  const f = await verifyFixture()
  const failed = await f.judge(false)
  if (!failed.ok) throw new Error(failed.error.message)
  const fixing = await f.reload()
  expect(fixing.iterations).toBe(1)
  const unread = await f.judge(true, false)
  if (!unread.ok) throw new Error(unread.error.message)
  const task = await f.reload()
  expect(task.iterations).toBe(1)
  expect((await readBuildRecord(f.ctx, task)).verification.map((i) => i.result)).toEqual([
    "fail",
    "pass",
  ])
  const lanes = (await pageState(f.ctx, task)).records?.lanes ?? []
  expect(lanes.find((lane) => lane.id === "judge")).toMatchObject({ state: "running", result: "" })
  // Verify is still in its fix mode until the round is read; the fix lane no longer says it works.
  expect(lanes.find((lane) => lane.id === "fix")?.state).not.toBe("running")
})
