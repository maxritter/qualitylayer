// Autonomous only skips the Plan gate: its finished change waits for the person's final review in
// Your turn, as under Verify only and both approvals.

import { expect, test } from "bun:test"
import type { TaskSummary } from "../../src/ui/api.ts"
import { shellGroups } from "../../src/ui/shell/model.ts"
import { summary } from "../helpers/uiFixtures.ts"

const now = 10_000

function atFinalReview(gateMode: string, verifyMode: "yours" | "rechecking"): TaskSummary {
  return {
    ...summary({ id: `p~${gateMode}-${verifyMode}`, project: "p", stage: "verify", verifyMode }),
    gateMode,
  } as TaskSummary
}

for (const gateMode of ["autonomous", "verify-only", "two-gates"]) {
  test(`${gateMode} at Verify waits for the person's final review`, () => {
    const task = atFinalReview(gateMode, "yours")
    const groups = shellGroups([task], "", "", now)
    expect(groups.you.map((t) => t.id)).toEqual([task.id])
    expect(groups.running).toEqual([])
  })

  test(`${gateMode} at Verify rechecking calls nobody: the change is being proven again`, () => {
    const groups = shellGroups([atFinalReview(gateMode, "rechecking")], "", "", now)
    expect(groups.you).toEqual([])
  })
}

test("autonomous Verify still checking stays with the running tasks", () => {
  const checking = {
    ...summary({ id: "p~checking", project: "p", stage: "verify", verifyMode: "checking" }),
    session: {
      agent: "claude-code",
      phase: "verify",
      state: "busy",
      heartbeat: now,
      since: now,
      checkout: "/repo",
    },
    gateMode: "autonomous",
  } as TaskSummary
  const groups = shellGroups([checking], "", "", now)
  expect(groups.you).toEqual([])
  expect(groups.running.map((t) => t.id)).toEqual([checking.id])
})
