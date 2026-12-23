// Where the stop guard and the App's run state draw the line in Verify: the person's review and an
// open exit question are theirs; a recheck that failed, and an exit nobody asked yet, are the agent's.

import { expect, test } from "bun:test"
import { join } from "node:path"
import { recordNeed } from "../../src/core/need/need.ts"
import { openExit } from "../../src/core/next/verify-exit.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { activeAutonomousStep } from "../../src/core/run/autonomous-step.ts"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import { intentFacts } from "../../src/core/run/intent.ts"
import { answerQuestion, showQuestion } from "../../src/core/task/question.ts"
import { appendEvent, createTask, loadTask, patchReadme } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"

async function inVerify() {
  const { ctx } = memCtx({ env: { QUALITYLAYER_SESSION: "lead" } })
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  const made = await createTask(ctx, repo.data, "Add a flag", { type: "feature" })
  await patchReadme(ctx, made, { base: "base", stage: "verify" })
  const task = await loadTask(ctx, repo.data, made.slug)
  if (!task) throw new Error("task missing")
  // The stage is set by hand, so no factory run stands beside it.
  return { ctx, task: { ...task, layout: undefined } }
}

test("a recheck that fails while the person's review is open stays the agent's", async () => {
  const { ctx, task } = await inVerify()
  await ctx.fs.atomicWrite(
    join(task.runtimeDir, "gate.json"),
    JSON.stringify({ id: "g1", target: "final", opened: 1, decision: "pending", session: "lead" }),
  )
  const boundary = async () =>
    (await intentFacts(ctx, task, { nativeSession: "lead" } as RunRecord)).boundary
  const step = () => activeAutonomousStep(ctx, task, "lead")

  await appendEvent(ctx, task, { event: "verify_result", passed: true, iteration: 1 })
  expect(await step()).toBeNull()
  expect(await boundary()).toBe("review")
  // Their comment starts a recheck, and its judge fails: the gate stays open for their approval.
  await appendEvent(ctx, task, { event: "verify_reopened" })
  expect((await step())?.stepLabel).toBe("Verify (rechecking)")
  expect(await boundary()).toBe("none")
  await appendEvent(ctx, task, { event: "verify_result", passed: false, iteration: 2 })
  expect((await step())?.stepLabel).toBe("Verify (fixing)")
  expect(await boundary()).toBe("none")
})

test("Verify's exit waits for the person only while its question is open", async () => {
  const { ctx, task } = await inVerify()
  const need = await recordNeed(ctx, task, {
    for: "T1",
    words: "Sign in to the staging account. The live check needs it",
    kind: "login",
  })
  expect(need.ok).toBe(true)
  const exit = await openExit(ctx, task, "person_needed", { fixable: false })
  const step = () => activeAutonomousStep(ctx, task, "lead")
  expect((await step())?.stepLabel).toBe("Verify (asked)")
  const question = exit.question as unknown as Parameters<typeof showQuestion>[2]
  expect((await showQuestion(ctx, task, question)).ok).toBe(true)
  expect(await step()).toBeNull()
  const answered = await answerQuestion(ctx, task, "Stop the task")
  expect(answered.ok, JSON.stringify(answered)).toBe(true)
  expect((await step())?.finishLabel).toContain("acted on")
})
