// Where the stop guard and the App's run state draw the line in Verify: an open review is the person's,
// and a change that moved under it is the agent's again.

import { afterAll, expect, test } from "bun:test"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { doneCmd } from "../../src/cli/commands/done.ts"
import { writeComments } from "../../src/core/gate/comment-types.ts"
import { activeAutonomousStep } from "../../src/core/run/autonomous-step.ts"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import { intentFacts } from "../../src/core/run/intent.ts"
import { approve, cleanWorlds, planned, unwrap, world } from "../helpers/stopWorld.ts"
import { planWithDoneMeans, TASK_PLAN } from "../helpers/taskDocs.ts"

afterAll(cleanWorlds)

test("a change that moves while the person's review is open is the agent's to finish", async () => {
  const w = await world()
  const plan = planWithDoneMeans(["It greets."], TASK_PLAN.replace("`bun test`", "`true`"))
  const { slug } = (await planned(w, plan)).task
  await approve(w, slug)
  const step = async () =>
    (await activeAutonomousStep(w.ctx, await w.load(slug), "lead"))?.stepLabel
  const boundary = async () =>
    (await intentFacts(w.ctx, await w.load(slug), { nativeSession: "lead" } as RunRecord)).boundary

  await writeFile(join(w.cwd, "greet.ts"), "export const greet = 'Hello'\n")
  expect(unwrap(await doneCmd(w.ctx, []))).toMatchObject({ kind: "missing" })
  expect(await step()).toBe("Verify (checking)")
  const left = ["--leave", "point:1", "--why", "Nothing here can show it."]
  expect(unwrap(await doneCmd(w.ctx, left))).toMatchObject({ kind: "ready" })
  expect(await step()).toBeUndefined()
  expect(await boundary()).toBe("review")
  // What they send on an artifact meanwhile is work: nobody hands the change in over it.
  const sent = { id: "ask", doc: "artifacts/a.html", quote: "Pay", remark: "Say Pay now" }
  const row = { ...sent, artifactReview: true as const, created: 1, delivered: false }
  await writeComments(w.ctx, await w.load(slug), [row])
  expect(unwrap(await doneCmd(w.ctx, left))).toMatchObject({
    kind: "missing",
    missing: [{ id: "comment:ask" }],
  })
  await writeComments(w.ctx, await w.load(slug), [])
  // Their comment is worked: the gate stays open for their approval, and the turn is not over.
  await writeFile(join(w.cwd, "greet.ts"), "export const greet = 'Hello there'\n")
  expect(await step()).toBe("Verify (rechecking)")
  expect(await boundary()).toBe("none")
})
