// The person asks for changes at the last stop: the run takes the way back its factory names, the named
// stage gets their words as its brief, and the review comes back to them. Standard stays in Verify.

import { afterEach, expect, test } from "bun:test"
import { join } from "node:path"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { ownStagePayload } from "../../src/core/factory-runtime/stage-compass.ts"
import { readComments, resolveComments } from "../../src/core/gate/comments.ts"
import { readGate, saveDecision, settle } from "../../src/core/gate/gate.ts"
import { writeGate } from "../../src/core/gate/gate-types.ts"
import { activeAutonomousStep } from "../../src/core/run/autonomous-step.ts"
import { readPendingWakes } from "../../src/core/run/pending-wake.ts"
import { appendEvent, patchReadme } from "../../src/core/task/store.ts"
import { readVerifyMode } from "../../src/core/task/verify-mode.ts"
import { verifyBudget } from "../../src/core/verify-budget.ts"
import { realCtx } from "../../src/ctx.ts"
import type { ResolvedFactoryRun } from "../../src/factory-contracts.ts"
import { putComments } from "../../src/server/api-comments.ts"
import { postGate } from "../../src/server/api-gates.ts"
import { postVerifyFeedback } from "../../src/server/verify-feedback.ts"
import { cleanFactoryTasks, taskOf } from "../helpers/factoryTask.ts"
import { unwrap } from "../helpers/stopWorld.ts"

afterEach(cleanFactoryTasks)

test.each([
  ["ql/hotfix", ["implement", "checks", "verify"]],
  ["ql/migration-zero-downtime", ["implement", "dry-run", "compatibility", "verify"]],
  ["ql/security-hardening", ["implement", "checks", "audit", "verify"]],
  ["ql/docs-and-release", ["update", "copy-checks", "media", "signoff"]],
  ["ql/ci-flake-healer", ["fix", "soak", "verify"]],
  ["ql/data-logic-change", ["build", "compare", "verify"]],
  ["ql/version-upgrade", ["upgrade", "compare", "verify"]],
  ["ql/performance-fix", ["build", "compare", "verify"]],
])(
  "%s: a request goes to the stage it names, and every stage after it runs again",
  async (factory, stages) => {
    const at = await taskOf(factory)
    await at.toReview()
    const before = await at.walk()
    await at.decide("changes", "Name the constant")
    expect(await at.run()).toMatchObject({ status: "running", executingStageId: stages[0] })
    expect((await at.next()).message).toContain("Name the constant")
    await at.toVerify()
    expect((await at.walk()).slice(before.length)).toEqual(stages)
  },
)

test("Delivery sent back twice runs its whole way twice, then the approval ships it", async () => {
  const at = await taskOf("ql/delivery")
  await at.toReview()
  const before = await at.walk()
  const way = ["implement", "simplify", "checks", "reviews", "verify"]
  await at.decide("changes", "Name the constant")
  expect((await at.load()).stage).toBe("implement")
  await at.toReview()
  expect((await at.load()).stage).toBe("verify")
  await at.decide("changes", "And test it")
  const back = await at.run()
  expect(back.attempts.at(-1)).toMatchObject({ stageId: "implement", visit: 3 })
  expect(back.returnBudgetsUsed).toEqual({})
  const gate = await at.toReview()
  expect((await at.walk()).slice(before.length)).toEqual([...way, ...way])
  expect(gate.earlier).toHaveLength(2)
  await at.decide("approved")
  expect((await at.run()).status).toBe("completed")
  expect((await at.load()).stage).toBe("shipped")
})

test("the build stage gets every comment of the batch, a line of the code with its place", async () => {
  const at = await taskOf("ql/bugfix")
  await at.ctx.fs.writeFile(join(at.cwd, "app.ts"), "one\n")
  const gate = await at.toReview()
  const task = await at.load()
  await putComments(at.ctx, at.id, { doc: "final", comments: [{ quote: "", remark: "Say why" }] })
  // A line comment as the Code side stores it.
  const path = join(task.runtimeDir, "comments.json")
  const drafts = JSON.parse(await at.ctx.fs.readFile(path)) as object[]
  const line = { anchor: { file: "app.ts", side: "new", line: 1 }, quote: "", created: 1 }
  await at.ctx.fs.writeFile(
    path,
    JSON.stringify([...drafts, { id: "c9", doc: "final", remark: "Rename this", ...line }]),
  )
  await at.decide("changes", "Two small things")
  const { message, moves } = await at.next()
  expect(message).toContain("at Verify & PR, so the change is back at Fix. They asked:")
  expect(message).toContain("Say why")
  expect(message).toContain("- c9 (app.ts:1): Rename this")
  expect(message).toContain("Two small things")
  expect(moves.map(({ command }) => command)).not.toContain("qualitylayer verify recheck")
  const [wake] = (await readPendingWakes(at.ctx, task)).filter(
    ({ trigger }) => trigger.kind === "gate-changes",
  )
  expect(wake?.prompt).toContain("so it is back at Fix")
  expect(wake?.prompt).toContain("qualitylayer next --task")

  // Another session that takes the task over reads the same; an answered comment leaves the list.
  const resumed = realCtx({ cwd: at.cwd, env: { ...at.env, CODEX_THREAD_ID: "resumed" } })
  expect((await at.next(resumed)).message).toContain("Rename this")
  await resolveComments(at.ctx, task, ["c9"], "Renamed.")
  expect((await at.next()).message).not.toContain("Rename this")
  await resolveComments(at.ctx, task, ["all"], "Done.")
  expect((await at.next()).message).toContain("Nothing they asked for is open")

  // The Stop hook keeps the agent in the stage; a comment written too late waits for the next decision.
  expect((await activeAutonomousStep(at.ctx, await at.load(), "lead"))?.stepLabel).toBe("Implement")
  await putComments(at.ctx, at.id, { doc: "final", comments: [{ quote: "", remark: "Too late" }] })
  expect((await at.next()).message).not.toContain("Too late")
  const reopened = await at.toReview()
  expect(reopened.earlier).toContain(gate.id)
  expect(await activeAutonomousStep(at.ctx, await at.load(), "lead")).toBeNull()
  await at.decide("changes")
  expect((await at.next()).message).toContain("Too late")
})

test("Verify starts over after the way back, and the first request is not lost with a cut-off settle", async () => {
  const at = await taskOf("ql/bugfix")
  const open = await at.toReview()
  const task = await at.load()
  unwrap(await saveDecision(at.ctx, task, "changes", { by: "cockpit", remark: "Again" }))
  // The decision is saved and nothing applied it yet: the run still stands at the review.
  expect((await at.run()).executingStageId).toBe("verify")
  const saved = await readGate(at.ctx, task)
  if (!saved) throw new Error("No decision")
  unwrap(await settle(at.ctx, task, saved, { app: true }))
  const moved = await at.run()
  expect(moved.executingStageId).toBe("fix")
  // Applied, but cut off before the gate said so: the replay moves and says nothing twice.
  await writeGate(at.ctx, task, saved)
  unwrap(await settle(at.ctx, await at.load(), saved, { app: true }))
  expect((await at.run()).revision).toBe(moved.revision)
  expect(await readComments(at.ctx, task)).toHaveLength(1)
  // The page the person still has open decides nothing any more.
  const late = await postGate(at.ctx, at.id, { decision: "approved", gateId: open.id })
  expect(late.ok).toBe(false)

  expect((await verifyBudget(at.ctx, task)).since).toBeNull()
  await at.passStage()
  expect(await readVerifyMode(at.ctx, await at.load())).toBe("checking")
})

test("in the agent's chat the request is a command, and every reply names a move", async () => {
  const at = await taskOf("ql/bugfix")
  await at.toReview()
  const review = await at.next()
  expect(review.message).toContain("it goes back to Fix, and the stages after it run again")
  expect(review.moves.map(({ command }) => command).join()).toContain("gate decide changes")
  const decided = unwrap(await gateCmd(at.ctx, ["decide", "changes", "Name", "it"])) as {
    then_do: string
    message: string
  }
  expect(decided.then_do).toBe("qualitylayer next")
  expect(decided.message).toContain("Name it")
  const again = unwrap(await gateCmd(at.ctx, ["decide", "changes", "Name", "it"]))
  expect(again).toMatchObject({ already: true, then_do: "qualitylayer next" })
  expect(unwrap(await gateCmd(at.ctx, ["wait", "--wait-seconds", "1"]))).toMatchObject({
    decision: "changes",
    message: expect.stringContaining("Name it"),
  })
  await at.toReview()
  await at.decide("changes", "Once more")
  await at.passStage()
  // The stage that took it up has ended: a wait does not hand the same request over again.
  expect(JSON.stringify(await gateCmd(at.ctx, ["wait", "--wait-seconds", "1"]))).not.toContain(
    "Once more",
  )
})

test("pins sent from the open review are a request too", async () => {
  const at = await taskOf("ql/bugfix")
  await at.toReview()
  const annotations = [{ screen: "Pager", x: 10, y: 20, note: "Too far left" }]
  unwrap(await postVerifyFeedback(at.ctx, at.id, { annotations }))
  expect((await at.run()).executingStageId).toBe("fix")
  expect((await at.next()).message).toContain("Too far left")
  // Sent while the stage works, a pin joins its list.
  unwrap(await postVerifyFeedback(at.ctx, at.id, { note: "And the label" }))
  expect((await at.next()).message).toContain("And the label")
})

test("Standard fixes a request inside Verify, as does a task sent back before this build", async () => {
  const at = await taskOf("ql/standard")
  await at.toReview()
  await at.decide("changes", "Name the constant")
  expect(await at.walk()).toEqual(["plan", "implement", "verify", "verify"])
  expect((await at.load()).stage).toBe("verify")
  const { mode, message, moves } = await at.next()
  expect(mode).toBe("rechecking")
  expect(message).not.toContain("the change is back")
  // The same decision applied again after a cut-off opens no further round.
  const saved = await readGate(at.ctx, await at.load())
  if (!saved) throw new Error("No decision")
  await writeGate(at.ctx, await at.load(), { ...saved, settled: false })
  unwrap(await settle(at.ctx, await at.load(), saved))
  expect(await at.walk()).toHaveLength(4)
  expect(moves[0]?.command).toBe("qualitylayer verify recheck")
  const [wake] = (await readPendingWakes(at.ctx, await at.load())).filter(
    ({ trigger }) => trigger.kind === "gate-changes",
  )
  expect(wake?.prompt).toContain("then run `qualitylayer verify recheck`")

  // Settled by the earlier build: the run never left the review, and the fix goes on in Verify.
  const old = await taskOf("ql/bugfix")
  const gate = await old.toReview()
  const task = await old.load()
  await writeGate(old.ctx, task, { ...gate, decision: "changes", settled: true, by: "cockpit" })
  await patchReadme(old.ctx, task, { gate: null })
  await appendEvent(old.ctx, task, {
    event: "gate_settled",
    target: "final",
    decision: "changes",
  })
  expect((await old.run()).executingStageId).toBe("verify")
  expect((await old.next()).mode).toBe("rechecking")
  await old.toReview()
  await old.decide("changes", "Now to Fix")
  expect((await old.run()).executingStageId).toBe("fix")
})

test("a factory that sends the request to a stage of its own gives that stage the words", async () => {
  const at = await taskOf("ql/delivery")
  await at.toReview()
  // The same pinned factory with another way back.
  const path = join((await at.load()).runtimeDir, "factory.lock.json")
  const lock = JSON.parse(await at.ctx.fs.readFile(path))
  const { run = lock } = lock as { run?: ResolvedFactoryRun }
  for (const edge of (run as ResolvedFactoryRun).pinnedSpec.blueprint.stages.verify?.to ?? [])
    if (edge.fact === "gate.changes-requested") edge.stage = "simplify"
  await at.ctx.fs.writeFile(path, JSON.stringify(lock))
  await at.decide("changes", "Fold the two helpers")
  expect((await at.run()).executingStageId).toBe("simplify")
  const payload = await ownStagePayload(at.ctx, await at.load(), "Go on.")
  expect(String(payload?.message)).toContain("Fold the two helpers")
  expect(String(payload?.message)).toContain("Simplify (round 2)")
  const reply = await at.next()
  expect(reply.message).toContain("Fold the two helpers")
  expect(reply.moves[0]?.command).toContain("factory complete")
})
