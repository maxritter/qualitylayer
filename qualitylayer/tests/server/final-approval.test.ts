import { expect, test } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { readAttestations } from "../../src/core/attestations.ts"
import { addAnswers, readComments } from "../../src/core/gate/comments.ts"
import {
  approvalWouldAskChanges,
  ensureFinalReview,
  invalidateGate,
  lockPath,
  open,
  readGate,
  record,
  reopenVerify,
  reviewStanding,
  saveDecision,
  settle,
  wait,
} from "../../src/core/gate/gate.ts"
import { gateRevision } from "../../src/core/gate/revision.ts"
import { recordSliceCommit } from "../../src/core/git/build-start.ts"
import { compass, shipVerb, verifyVerbCmd } from "../../src/core/next.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { readShipRecord, writeShipRecord } from "../../src/core/ship/choice.ts"
import { readClosedPass } from "../../src/core/ship/closing-record.ts"
import { bodyFilePath } from "../../src/core/ship/pr-body.ts"
import { taskItems } from "../../src/core/task/items.ts"
import { advance } from "../../src/core/task/machine.ts"
import { askQuestion, openQuestion } from "../../src/core/task/question.ts"
import {
  appendEvent,
  listTasks,
  loadTask,
  readEvents,
  readmeFrontmatter,
} from "../../src/core/task/store.ts"
import { readVerifyMode } from "../../src/core/task/verify-mode.ts"
import { readAssignment, verificationCurrent } from "../../src/core/verification.ts"
import { realCtx } from "../../src/ctx.ts"
import {
  openChosenPullRequest,
  postGate,
  postQuestionAnswer,
  taskDetail,
  warmTasks,
} from "../../src/server/api.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { verifyFixture, writeAgentVerify } from "../helpers/verifyFixture.ts"

async function legacyReview() {
  const f = await verifyFixture()
  const assigned = await f.judge(true, false)
  if (!assigned.ok) throw new Error(assigned.error.message)
  const path = join((await f.reload()).dir, "agents/03-verify.md")
  // The judgement is handed in: it passed, so the change is the person's to review.
  expect((await verifyVerbCmd(f.ctx, "judge")).ok).toBe(true)
  await writeAgentVerify(f)
  const current = await f.reload()
  await f.ctx.fs.writeFile(
    join(f.ctx.home, "projects", current.repoId, "project.json"),
    JSON.stringify({ id: current.repoId, paths: [current.repoRoot], name: "fixture" }),
  )
  await f.ctx.fs.writeFile(
    join(current.runtimeDir, "gate.json"),
    JSON.stringify({
      id: "legacy-final",
      target: "final",
      revision: "legacy-metadata-digest",
      opened: 1,
      decision: "pending",
      waitsFor: "verify",
      session: "stopped-agent",
    }),
  )
  await f.ctx.fs.writeFile(
    join(current.runtimeDir, "question.json"),
    JSON.stringify({
      id: "legacy-confirm",
      gate: "final",
      gateId: "legacy-final",
      item: "verify:confirm:done:1",
      question: "Confirm the screenshot?",
      choices: [{ label: "Confirmed" }, { label: "Not yet" }],
      number: 1,
      asked: 1,
      session: "stopped-agent",
    }),
  )
  await f.ctx.fs.writeFile(
    join(current.runtimeDir, "attestations.json"),
    JSON.stringify([{ item: "done:13", text: "A real earlier confirmation", by: "you", at: 1 }]),
  )
  await f.ctx.fs.remove(join(current.runtimeDir, "session.json"))
  const body = async () => {
    const gate = await readGate(f.ctx, current)
    return {
      decision: "approved",
      gateId: gate?.id,
      revision: gate?.revision,
    }
  }
  return { ...f, task: current, id: `${current.repoId}~${current.slug}`, verify: path, body }
}

test("the persisted Plan approval becomes a new final gate owned by the current build session", async () => {
  const f = await verifyFixture(undefined, { env: { CODEX_SESSION_ID: "build-session" } })
  await f.judge()
  await writeAgentVerify(f)
  const task = await f.reload()
  const plan = {
    id: "approved-plan",
    target: "01-plan.md",
    opened: 1,
    decision: "approved",
    settled: true,
    session: "planning-session",
  }
  const baseline = await f.ctx.fs.readFile(join(task.runtimeDir, "plan-baseline.json"))
  await f.ctx.fs.writeFile(join(task.runtimeDir, "gate.json"), JSON.stringify(plan))
  const opened = await open(f.ctx, task, "final")
  expect(opened.ok, JSON.stringify(opened)).toBe(true)
  const gate = await readGate(f.ctx, task)
  expect(gate?.target).toBe("final")
  expect(gate?.id).not.toBe(plan.id)
  expect(gate?.decision).toBe("pending")
  expect(gate?.session).toBe("build-session")
  expect(await ensureFinalReview(f.ctx, task)).toEqual(gate)
  expect(await f.ctx.fs.readFile(join(task.runtimeDir, "plan-baseline.json"))).toBe(baseline)
  expect(
    (
      await record(f.ctx, task, "approved", {
        by: "cockpit",
        gateId: gate?.id,
        revision: gate?.revision,
      })
    ).ok,
  ).toBe(true)
  const approved = await readGate(f.ctx, task)
  expect(await ensureFinalReview(f.ctx, task)).toEqual(approved)
  if (!approved) throw new Error("Missing approval")
  expect((await settle(f.ctx, task, approved, { app: true })).ok).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
})

test("a settled final stays shipped until a follow-up reaches the person's review and receives its own approval", async () => {
  const f = await legacyReview()
  await ensureFinalReview(f.ctx, f.task)
  expect((await postGate(f.ctx, f.id, await f.body())).ok).toBe(true)
  const shipped = await f.reload()
  const settled = await readGate(f.ctx, shipped)
  expect(settled?.settled).toBe(true)
  expect(await ensureFinalReview(f.ctx, shipped)).toEqual(settled)
  // The follow-up was built and judged again: its pass stands, so the person reviews it.
  const reopened = await advance(f.ctx, shipped, "follow_up")
  if (!reopened.ok) throw new Error(reopened.error.message)
  const built = await advance(f.ctx, reopened.data, "tasks_complete")
  if (!built.ok) throw new Error(built.error.message)
  await appendEvent(f.ctx, shipped, { event: "verify_result", passed: true, iteration: 2 })
  const followup = await f.reload()
  const pending = await ensureFinalReview(f.ctx, followup)
  expect(pending?.id).not.toBe(settled?.id)
  expect(pending?.decision).toBe("pending")
  expect(pending?.settled).toBeUndefined()
  expect(await ensureFinalReview(f.ctx, followup)).toEqual(pending)
  // The Plan file's status names the step the follow-up is in: Verify, where the person reviews.
  expect((await readmeFrontmatter(f.ctx, followup)).status).toBe("verify")
  expect(await f.ctx.fs.exists(join(followup.runtimeDir, "closing-ready.json"))).toBe(false)
  expect(await f.ctx.fs.exists(join(followup.runtimeDir, "ship.json"))).toBe(false)
  expect(
    (await readEvents(f.ctx, followup)).some(
      (event) => event.event === "gate_superseded" && event.gate === settled?.id,
    ),
  ).toBe(true)
  expect((await postGate(f.ctx, f.id, await f.body())).ok).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
})

test("a fresh App view recovers a legacy evidence gate and approves once with the agent absent", async () => {
  const f = await legacyReview()
  // The judge's records stand as written; QualityLayer fills its own markers above them.
  const judged = async () => (await f.ctx.fs.readFile(f.verify)).split("## Verification")[1]
  const evidence = await judged()
  const checks = await f.ctx.fs.readFile(join(f.task.runtimeDir, "checks.json"))
  const attestations = await readAttestations(f.ctx, f.task)
  const detail = await taskDetail(f.ctx, f.id, { proofFiles: false })
  if (!detail.ok) throw new Error(detail.error.message)
  expect(detail.data.gate?.id).toBe("legacy-final")
  expect(detail.data.gate?.locked).toBeNull()
  expect(detail.data.question).toBeNull()
  const opened = await open(f.ctx, await f.reload(), "final")
  if (!opened.ok) throw new Error(opened.error.message)
  expect(opened.data.chat_review).toHaveLength(1)
  expect(opened.data.question_batch).toBeUndefined()
  const body = await f.body()
  const approved = await postGate(f.ctx, f.id, body)
  expect(approved.ok, JSON.stringify(approved)).toBe(true)
  expect((await readGate(f.ctx, f.task))?.decision).toBe("approved")
  expect((await f.reload()).stage).toBe("shipped")
  expect((await postGate(f.ctx, f.id, body)).ok).toBe(true)
  expect(
    (await readEvents(f.ctx, f.task)).filter(
      (event) => event.event === "gate_decided" && event.target === "final",
    ),
  ).toHaveLength(1)
  expect(await judged()).toBe(evidence)
  expect(await f.ctx.fs.readFile(join(f.task.runtimeDir, "checks.json"))).toBe(checks)
  expect(await readAttestations(f.ctx, f.task)).toEqual(attestations)
  expect(await verificationCurrent(f.ctx, await f.reload())).toBe(true)
})

test("bookkeeping changes keep the displayed final authority", async () => {
  const f = await legacyReview()
  const gate = await ensureFinalReview(f.ctx, f.task)
  if (!gate?.revision) throw new Error("Missing recovered Review")
  const body = await f.body()
  await f.ctx.fs.writeFile(f.verify, `${await f.ctx.fs.readFile(f.verify)}\nA later check note.\n`)
  await f.ctx.fs.writeFile(join(f.task.dir, "evidence", "late.txt"), "Later capture output")
  await f.ctx.fs.writeFile(
    join(f.task.runtimeDir, "checks", "later.progress.json"),
    JSON.stringify({ running: true }),
  )
  expect(await gateRevision(f.ctx, f.task, "final")).toEqual(gate.revision)
  expect(await ensureFinalReview(f.ctx, f.task)).toEqual(gate)
  const result = await postGate(f.ctx, f.id, body)
  expect(result.ok, JSON.stringify(result)).toBe(true)
  expect((await readGate(f.ctx, f.task))?.finalReview).toEqual(gate?.finalReview)
})

test("the person's App approval saves even when owned code or approved scope moved unseen", async () => {
  for (const change of ["code", "scope"] as const) {
    const f = await legacyReview()
    const gate = await ensureFinalReview(f.ctx, f.task)
    const body = await f.body()
    if (change === "code") f.commitCode()
    else {
      const plan = join(f.task.dir, "01-plan.md")
      await f.ctx.fs.writeFile(plan, `${await f.ctx.fs.readFile(plan)}\nA changed requirement.\n`)
    }
    const saved = await postGate(f.ctx, f.id, body)
    expect(saved.ok, JSON.stringify(saved)).toBe(true)
    const approved = await readGate(f.ctx, f.task)
    expect(approved?.decision).toBe("approved")
    expect(approved?.by).toBe("cockpit")
    expect(approved?.id).toBe(gate?.id)
    // A second post of the same approval stays ok.
    expect((await postGate(f.ctx, f.id, body)).ok).toBe(true)
    expect((await f.reload()).stage).toBe("shipped")
  }
})

test("a check that fails after the passing review does not hold the person's approval", async () => {
  const f = await legacyReview()
  const gate = await ensureFinalReview(f.ctx, f.task)
  const body = await f.body()
  await f.ctx.fs.writeFile(
    f.verify,
    `${await f.ctx.fs.readFile(f.verify)}\n- [MISSING] done 99: A newly discovered unavailable runtime check.\n`,
  )
  const saved = await postGate(f.ctx, f.id, body)
  expect(saved.ok, JSON.stringify(saved)).toBe(true)
  const approved = await readGate(f.ctx, f.task)
  expect(approved?.decision).toBe("approved")
  expect(approved?.by).toBe("cockpit")
  expect(approved?.id).toBe(gate?.id)
  expect((await postGate(f.ctx, f.id, await f.body())).ok).toBe(true)
})

test("a pre-migration tab's approval by gate id alone is saved", async () => {
  const f = await legacyReview()
  const shown = await ensureFinalReview(f.ctx, f.task)
  const saved = await postGate(f.ctx, f.id, { decision: "approved", gateId: shown?.id })
  expect(saved.ok, JSON.stringify(saved)).toBe(true)
  expect((await readGate(f.ctx, f.task))?.decision).toBe("approved")
})

test("a point only the person can check stays an optional question beside the approval", async () => {
  const f = await verifyFixture()
  // The judge records Done means 1 as the person's own.
  const assigned = await f.judge(true, false)
  if (!assigned.ok) throw new Error(assigned.error.message)
  const log = String(assigned.data.record_in)
  await f.ctx.fs.writeFile(
    log,
    (await f.ctx.fs.readFile(log)).replace("- [PASS] done 1:", "- [USER] done 1:"),
  )
  await verifyVerbCmd(f.ctx, "judge")
  const task = await f.reload()
  await writeAgentVerify(f)
  const id = `${task.repoId}~${task.slug}`
  await f.ctx.fs.writeFile(
    join(f.ctx.home, "projects", task.repoId, "project.json"),
    JSON.stringify({ id: task.repoId, paths: [task.repoRoot], name: "fixture" }),
  )
  const gate = await ensureFinalReview(f.ctx, task)
  if (!gate) throw new Error("Missing Review")
  const items = await taskItems(f.ctx, await f.reload(), gate)
  expect(items.find((item) => item.id === "verify:confirm:done:1")?.state).toBe("open")
  expect(
    (await postGate(f.ctx, id, { decision: "approved", gateId: gate.id, revision: gate.revision }))
      .ok,
  ).toBe(true)
  expect(await readAttestations(f.ctx, task)).toEqual([])
  expect(await f.ctx.fs.readFile(join(task.dir, "03-verify.md"))).not.toContain("not verified")
})

test("the final approval closes the task once, without the original agent, a commit or a push", async () => {
  // The closing record stays on disk; committing it is the person's choice (ship/closing-record.ts).
  const f = await legacyReview()
  await ensureFinalReview(f.ctx, f.task)
  const body = await f.body()
  const calls: string[][] = []
  const run = f.ctx.git.run
  f.ctx.git.run = async (root, args, options) => {
    calls.push(args)
    return run(root, args, options)
  }
  f.rejectCommit(true)
  expect((await postGate(f.ctx, f.id, body)).ok).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  expect(
    (await readEvents(f.ctx, f.task)).filter(
      (event) => event.event === "gate_decided" && event.target === "final",
    ),
  ).toHaveLength(1)
  expect(calls.some((args) => ["push", "add", "commit"].includes(args[0] ?? ""))).toBe(false)
})

test("code changed after a passing review does not hold the person's approval, and the agent's read moves nothing", async () => {
  const f = await verifyFixture()
  await f.judge()
  const task = await f.reload()
  await writeAgentVerify(f)
  const id = `${task.repoId}~${task.slug}`
  await f.ctx.fs.writeFile(
    join(f.ctx.home, "projects", task.repoId, "project.json"),
    JSON.stringify({ id: task.repoId, paths: [task.repoRoot], name: "fixture" }),
  )
  const first = await ensureFinalReview(f.ctx, task)
  expect(first?.finalReview).toBeDefined()
  f.commitCode()
  const fresh = await ensureFinalReview(f.ctx, task)
  if (!fresh) throw new Error("Missing Review")
  expect(fresh.id).not.toBe(first?.id)
  const saved = await postGate(f.ctx, id, {
    decision: "approved",
    gateId: fresh.id,
    revision: fresh.revision,
  })
  expect(saved.ok, JSON.stringify(saved)).toBe(true)
  const approved = await readGate(f.ctx, task)
  expect(approved?.decision).toBe("approved")
  expect(approved?.by).toBe("cockpit")
  expect((await f.reload()).stage).toBe("shipped")
  expect((await compass(f.ctx)).ok).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
})

for (const change of ["code", "unresolved evidence"] as const)
  test(`the person's approval still saves when ${change} changed after the first approval check`, async () => {
    const f = await legacyReview()
    const gate = await ensureFinalReview(f.ctx, f.task)
    const body = await f.body()
    const write = f.ctx.fs.atomicWrite
    let moved = false
    f.ctx.fs.atomicWrite = async (path, text, options) => {
      await write(path, text, options)
      if (!moved && path.endsWith("/ship-choice.json")) {
        moved = true
        if (change === "code") f.commitCode()
        else
          await f.ctx.fs.writeFile(
            f.verify,
            `${await f.ctx.fs.readFile(f.verify)}\n- [MISSING] done 99: A new risk appeared during saving.\n`,
          )
      }
    }
    const saved = await record(f.ctx, f.task, "approved", { ...body, by: "cockpit" })
    expect(saved.ok, JSON.stringify(saved)).toBe(true)
    expect(moved).toBe(true)
    const approved = await readGate(f.ctx, f.task)
    expect(approved?.decision).toBe("approved")
    expect(approved?.by).toBe("cockpit")
    expect(approved?.id).toBe(gate?.id)
    expect(
      (await readEvents(f.ctx, f.task)).filter(
        (event) => event.event === "gate_decided" && event.target === "final",
      ),
    ).toHaveLength(1)
  })

test("code changed after the saved approval does not take it back: the person's approval settles and ships", async () => {
  const f = await legacyReview()
  const gate = await ensureFinalReview(f.ctx, f.task)
  if (!gate) throw new Error("Missing Review")
  // Saved and cut off before it was applied (`record` applies at once).
  expect(
    (await saveDecision(f.ctx, f.task, "approved", { ...(await f.body()), by: "cockpit" })).ok,
  ).toBe(true)
  const approved = await readGate(f.ctx, f.task)
  if (!approved) throw new Error("Missing approval")
  f.commitCode()
  expect((await settle(f.ctx, f.task, approved, { app: true })).ok).toBe(true)
  const kept = await readGate(f.ctx, f.task)
  expect(kept?.decision).toBe("approved")
  expect(kept?.id).toBe(approved.id)
  expect((await f.reload()).stage).toBe("shipped")
  expect(await f.ctx.fs.exists(join(f.task.runtimeDir, "ship.json"))).toBe(true)
  expect((await readEvents(f.ctx, f.task)).some((event) => event.event === "gate_superseded")).toBe(
    false,
  )
})

test("a saved request for changes is kept when the code moves and the review is read again", async () => {
  const f = await legacyReview()
  await ensureFinalReview(f.ctx, f.task)
  const asked = { ...(await f.body()), by: "cockpit", remark: "Rename the flag" }
  expect((await saveDecision(f.ctx, f.task, "changes", asked)).ok).toBe(true)
  const saved = await readGate(f.ctx, f.task)
  f.commitCode()
  expect(await ensureFinalReview(f.ctx, f.task)).toEqual(saved)
  expect(saved).toMatchObject({ decision: "changes", requestChanges: { text: "Rename the flag" } })
})

/** What the look at the pull request records for an approving review of `revision`. */
const onGitHub = (revision: string) => ({
  by: "outside",
  outside: { via: "github" as const, url: "https://github.com/a/b/pull/1", login: "ada", revision },
})

test("an approval on GitHub counts only for the commit that is here now", async () => {
  const f = await legacyReview()
  await ensureFinalReview(f.ctx, f.task)
  const refused = await record(f.ctx, f.task, "approved", onGitHub("0".repeat(40)))
  expect(refused).toMatchObject({ ok: false, error: { code: "review_pending" } })
  expect((await readGate(f.ctx, f.task))?.decision).toBe("pending")
  expect((await record(f.ctx, f.task, "approved", onGitHub("head"))).ok).toBe(true)
  expect(await readGate(f.ctx, f.task)).toMatchObject({ outside: { login: "ada" } })
})

test("owned source changed while the closing begins does not undo the person's approval", async () => {
  const f = await legacyReview()
  await ensureFinalReview(f.ctx, f.task)
  // The owned code moves once the approval is recorded and the closing has begun, before its record.
  const atomicWrite = f.ctx.fs.atomicWrite.bind(f.ctx.fs)
  let moved = false
  f.ctx.fs.atomicWrite = async (path, data) => {
    await atomicWrite(path, data)
    if (!moved && path.endsWith("closing-pending")) {
      moved = true
      f.commitCode()
    }
  }
  const saved = await postGate(f.ctx, f.id, await f.body())
  expect(saved.ok, JSON.stringify(saved)).toBe(true)
  expect(moved).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  expect((await readGate(f.ctx, f.task))?.decision).toBe("approved")
  expect(await f.ctx.fs.exists(join(f.task.runtimeDir, "ship.json"))).toBe(true)
  expect((await readEvents(f.ctx, f.task)).some((event) => event.event === "gate_superseded")).toBe(
    false,
  )
})

test("a passing-review approval settles even when newer owned code exists, keeping the verification record unchanged", async () => {
  const f = await verifyFixture()
  await f.judge()
  const task = await f.reload()
  await writeAgentVerify(f)
  const gate = await ensureFinalReview(f.ctx, task)
  if (!gate) throw new Error("Missing Review")
  const verification = await f.ctx.fs.readFile(join(task.runtimeDir, "verification.json"))
  expect(
    (
      await saveDecision(f.ctx, task, "approved", {
        by: "cockpit",
        gateId: gate.id,
        revision: gate.revision,
      })
    ).ok,
  ).toBe(true)
  const approved = await readGate(f.ctx, task)
  if (!approved) throw new Error("Missing saved approval")
  const judged = (await readAssignment(f.ctx, task))?.head
  if (!judged) throw new Error("Missing judged commit")
  f.commitCode()
  expect((await reviewStanding(f.ctx, task)).passStands).toBe(false)
  expect((await settle(f.ctx, task, approved, { app: true })).ok).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  // The task closes, but as approved: the judge passed other code than the code approved.
  expect((await readmeFrontmatter(f.ctx, await f.reload())).status).toBe("approved")
  const closing = JSON.parse(await f.ctx.fs.readFile(join(task.runtimeDir, "closing-ready.json")))
  expect(closing.closing.status).toBe("approved")
  expect(await f.ctx.fs.readFile(join(task.runtimeDir, "verification.json"))).toBe(verification)
  // The Review file names the commit the passes were judged on; the request's body claims no plain pass.
  const said = `passed on commit ${judged.slice(0, 7)}; the code changed since`
  const review = await f.ctx.fs.readFile(join(task.dir, "03-verify.md"))
  expect(review).toContain(said)
  for (const text of [review, await f.ctx.fs.readFile(bodyFilePath(task))])
    expect(text).not.toMatch(/points? pass( ·|$)/m)
})

test("an approval of the code the judge passed closes as verified, with the plain pass line", async () => {
  const f = await verifyFixture()
  await f.judge()
  const task = await f.reload()
  await writeAgentVerify(f)
  const gate = await ensureFinalReview(f.ctx, task)
  if (!gate) throw new Error("Missing Review")
  expect((await record(f.ctx, task, "approved", { by: "cockpit", gateId: gate.id })).ok).toBe(true)
  const approved = await readGate(f.ctx, task)
  if (!approved) throw new Error("Missing saved approval")
  expect((await settle(f.ctx, task, approved, { app: true })).ok).toBe(true)
  expect((await readmeFrontmatter(f.ctx, await f.reload())).status).toBe("verified")
  const text = await f.ctx.fs.readFile(join(task.dir, "03-verify.md"))
  expect(text).toMatch(/All \d+ points? pass( ·|$)/m)
  expect(text).not.toContain("passed on commit")
})

test("a page read between the saved approval and its settlement keeps the approval", async () => {
  const f = await legacyReview()
  const shown = await ensureFinalReview(f.ctx, f.task)
  if (!shown) throw new Error("Missing Review")
  // The person approves the Review they see, after the code moved.
  f.commitCode()
  expect(
    (await saveDecision(f.ctx, f.task, "approved", { ...(await f.body()), by: "cockpit" })).ok,
  ).toBe(true)
  const approved = await readGate(f.ctx, f.task)
  if (!approved) throw new Error("Missing approval")
  // Another page reads the task before the approval is applied.
  const read = await ensureFinalReview(f.ctx, f.task)
  expect(read?.id).toBe(shown.id)
  expect(read?.decision).toBe("approved")
  const detail = await taskDetail(f.ctx, f.id, { proofFiles: false })
  expect(detail.ok).toBe(true)
  expect((await readGate(f.ctx, f.task))?.id).toBe(shown.id)
  const settled = await settle(f.ctx, f.task, approved, { app: true })
  expect(settled.ok, JSON.stringify(settled)).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  expect((await readEvents(f.ctx, f.task)).some((event) => event.event === "gate_superseded")).toBe(
    false,
  )
})

test("an invalidation leaves a decided final gate for its settlement", async () => {
  const f = await legacyReview()
  await ensureFinalReview(f.ctx, f.task)
  expect(
    (await saveDecision(f.ctx, f.task, "approved", { ...(await f.body()), by: "cockpit" })).ok,
  ).toBe(true)
  await invalidateGate(f.ctx, f.task)
  const kept = await readGate(f.ctx, f.task)
  expect(kept?.decision).toBe("approved")
  expect(kept?.settled).toBeUndefined()
  if (!kept) throw new Error("Missing approval")
  expect((await settle(f.ctx, f.task, kept, { app: true })).ok).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
})

test("an earlier opening of this task's final Review still approves it", async () => {
  const f = await verifyFixture()
  await f.judge()
  const task = await f.reload()
  await writeAgentVerify(f)
  const first = await ensureFinalReview(f.ctx, task)
  f.commitCode()
  const second = await ensureFinalReview(f.ctx, task)
  f.commitCode()
  const current = await ensureFinalReview(f.ctx, task)
  expect(new Set([first?.id, second?.id, current?.id]).size).toBe(3)
  const saved = await record(f.ctx, task, "approved", {
    by: "cockpit",
    gateId: first?.id,
    revision: first?.revision,
  })
  expect(saved.ok, JSON.stringify(saved)).toBe(true)
  const approved = await readGate(f.ctx, task)
  expect(approved?.id).toBe(current?.id)
  expect(approved?.decision).toBe("approved")
})

test("a gate id that never belonged to this final Review does not approve it", async () => {
  const f = await legacyReview()
  // The Plan's own gate, as a tab that still shows the Plan would send it.
  const plan = "plan-gate-of-this-task"
  await f.ctx.fs.writeFile(
    join(f.task.runtimeDir, "gate.json"),
    JSON.stringify({
      id: plan,
      target: "01-plan.md",
      opened: 1,
      decision: "approved",
      settled: true,
    }),
  )
  const gate = await ensureFinalReview(f.ctx, f.task)
  if (!gate?.id) throw new Error("Missing Review")
  expect(gate.id).not.toBe(plan)
  for (const gateId of [plan, "final-gate-of-another-task", "no-such-gate"]) {
    const refused = await postGate(f.ctx, f.id, { decision: "approved", gateId, revision: "other" })
    expect(refused.ok).toBe(false)
    if (refused.ok) throw new Error("approved")
    expect(refused.error.message).toContain("Reload the Verify page")
    const kept = await readGate(f.ctx, f.task)
    expect(kept?.decision).toBe("pending")
    expect(kept?.id).toBe(gate.id)
  }
  expect((await f.reload()).stage).toBe("verify")
  expect(await f.ctx.fs.exists(join(f.task.runtimeDir, "ship-choice.json"))).toBe(false)
  // An approval that names no gate (typed in the chat) still saves.
  expect((await record(f.ctx, f.task, "approved", { by: "chat" })).ok).toBe(true)
  expect((await readGate(f.ctx, f.task))?.decision).toBe("approved")
})

test("a foreign gate id is refused on an already approved Review too", async () => {
  const f = await legacyReview()
  await ensureFinalReview(f.ctx, f.task)
  expect((await record(f.ctx, f.task, "approved", { ...(await f.body()), by: "cockpit" })).ok).toBe(
    true,
  )
  const refused = await record(f.ctx, f.task, "approved", { by: "cockpit", gateId: "no-such-gate" })
  expect(refused.ok).toBe(false)
  expect((await record(f.ctx, f.task, "approved", { ...(await f.body()), by: "cockpit" })).ok).toBe(
    true,
  )
})

/** A task in Verify with a standing pass (the person's review), its review on a page of the App. */
async function shownReview(env?: Record<string, string>) {
  const f = await verifyFixture(undefined, env !== undefined ? { env } : {})
  await f.judge()
  await writeAgentVerify(f)
  const task = await f.reload()
  await f.ctx.fs.writeFile(
    join(f.ctx.home, "projects", task.repoId, "project.json"),
    JSON.stringify({ id: task.repoId, paths: [task.repoRoot], name: "fixture" }),
  )
  const opened = await ensureFinalReview(f.ctx, task)
  if (!opened?.id) throw new Error("Missing Review")
  const shown = { ...opened, id: opened.id }
  const approve = { decision: "approved", gateId: shown.id, revision: shown.revision }
  return { ...f, task, id: `${task.repoId}~${task.slug}`, shown, approve }
}

/** Run `during` once, just before the next taking of the task's gate lock. */
function beforeGateLock(f: Awaited<ReturnType<typeof shownReview>>, during: () => Promise<void>) {
  const withLock = f.ctx.fs.withLock
  let ran = false
  f.ctx.fs.withLock = async (path, action, options) => {
    if (!ran && path === lockPath(f.task)) {
      ran = true
      await during()
    }
    return withLock(path, action, options)
  }
  return () => ran
}

const superseded = async (f: Awaited<ReturnType<typeof shownReview>>) =>
  (await readEvents(f.ctx, f.task)).some((event) => event.event === "gate_superseded")

/**
 * The task's code moves and the agent asks for a recheck while the person has the review open: a
 * judge is handed the new commit, so Verify rechecks (a recheck with nothing moved keeps the pass).
 */
async function recheckAfterChange(f: Awaited<ReturnType<typeof shownReview>>) {
  f.commitCode()
  await f.recordChecks()
  expect((await verifyVerbCmd(f.ctx, "recheck")).ok).toBe(true)
  expect(await readVerifyMode(f.ctx, await f.reload())).toBe("rechecking")
}

test("a recheck with nothing moved keeps the standing pass: the review is the person's at once and a plain approval closes the task", async () => {
  const f = await shownReview()
  expect((await verifyVerbCmd(f.ctx, "recheck")).ok).toBe(true)
  expect(await readVerifyMode(f.ctx, await f.reload())).toBe("yours")
  expect((await readGate(f.ctx, f.task))?.id).toBe(f.shown.id)
  const saved = await postGate(f.ctx, f.id, f.approve)
  expect(saved.ok, JSON.stringify(saved)).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  const approved = await readGate(f.ctx, f.task)
  expect(approved?.id).toBe(f.shown.id)
  expect(approved?.approvedDuring).toBeUndefined()
  expect((await readmeFrontmatter(f.ctx, await f.reload())).status).toBe("verified")
})

for (const during of ["verify"] as const)
  test(`Approve from a review page still open while the task is rechecked in ${during} closes the task at once, with no agent running`, async () => {
    const f = await shownReview()
    const judged = (await readAssignment(f.ctx, f.task))?.head
    if (!judged) throw new Error("Missing judged commit")
    // The code moves and the agent asks for a recheck while the person still has the review open.
    await recheckAfterChange(f)
    expect((await f.reload()).stage).toBe(during)
    const source = join(f.task.repoRoot, "src/main.ts")
    const edits = await f.ctx.fs.readFile(source)
    // No agent moves from here on: the App's Approve alone closes the task.
    const saved = await postGate(f.ctx, f.id, f.approve)
    expect(saved.ok, JSON.stringify(saved)).toBe(true)
    expect((await f.reload()).stage).toBe("shipped")
    const approved = await readGate(f.ctx, f.task)
    expect(approved?.decision).toBe("approved")
    expect(approved?.by).toBe("cockpit")
    expect(approved?.settled).toBe(true)
    // The approval is on record for the Review the person saw, and says where the task was.
    expect(approved?.id).toBe(f.shown.id)
    expect(approved?.revision).toBe(f.shown.revision)
    expect(approved?.approvedDuring).toBe(during)
    // The recheck did not finish: the record claims the approval, not a pass, and names the judged commit.
    expect((await readmeFrontmatter(f.ctx, await f.reload())).status).toBe("approved")
    const shipped = JSON.parse(await f.ctx.fs.readFile(join(f.task.runtimeDir, "ship.json")))
    expect(shipped.closing.status).toBe("approved")
    const review = await f.ctx.fs.readFile(join(f.task.dir, "03-verify.md"))
    expect(review).toContain(`passed on commit ${judged.slice(0, 7)}; `)
    expect(review).not.toMatch(/points? pass( ·|$)/m)
    expect(await f.ctx.fs.readFile(source)).toBe(edits)
    // A second click is harmless.
    expect((await postGate(f.ctx, f.id, f.approve)).ok).toBe(true)
    // An agent that was still running meets the ordinary ship step, once.
    const heard = await shipVerb(f.ctx)
    expect(heard.ok, JSON.stringify(heard)).toBe(true)
    // After it the task is closed like any shipped task: whatever the agent asks next finds no open
    // task, and nothing moves it.
    expect((await compass(f.ctx)).ok).toBe(true)
    for (const verb of ["recheck", "judge"] as const) {
      const reply = await verifyVerbCmd(f.ctx, verb)
      if (!reply.ok) expect(reply.error.message).toContain("No open task")
      expect((await readmeFrontmatter(f.ctx, f.task)).stage).toBe("shipped")
    }
    expect((await readGate(f.ctx, f.task))?.settled).toBe(true)
    expect(await f.ctx.fs.readFile(source)).toBe(edits)
    expect(await superseded(f)).toBe(false)
    const events = await readEvents(f.ctx, f.task)
    expect(
      events.filter((event) => event.event === "gate_decided" && event.target === "final"),
    ).toHaveLength(1)
    expect(events.filter((event) => event.event === "task_shipped")).toHaveLength(1)
    expect(events.findLast((event) => event.event === "gate_approved")).toMatchObject({
      from: during,
      to: "shipped",
    })
  })

for (const during of ["verify"] as const)
  test(`Approve on the approval question's App card, with the task rechecked in ${during}, saves and closes as the header button does`, async () => {
    const f = await shownReview()
    const opened = await open(f.ctx, f.task, "final")
    if (!opened.ok) throw new Error(opened.error.message)
    const approval = opened.data.chat_review.find((q) => q.item === undefined)
    if (!approval) throw new Error("Missing the approval question")
    const asked = await askQuestion(f.ctx, f.task, approval)
    if (!asked.ok) throw new Error(asked.error.message)
    // The card is on the person's screen; the code moves and the agent asks for a recheck before
    // they answer it.
    await recheckAfterChange(f)
    expect((await f.reload()).stage).toBe(during)
    const waiting = await openQuestion(f.ctx, await f.reload())
    expect(waiting?.id).toBe(asked.data.question.id)
    const choice = approval.choices.findIndex((c) => c.label === "Approve")
    const answered = await postQuestionAnswer(f.ctx, f.id, { id: waiting?.id, choice })
    expect(answered.ok, JSON.stringify(answered)).toBe(true)
    expect((await f.reload()).stage).toBe("shipped")
    const approved = await readGate(f.ctx, f.task)
    expect(approved?.id).toBe(f.shown.id)
    expect(approved?.decision).toBe("approved")
    expect(approved?.by).toBe("cockpit")
    expect(approved?.approvedDuring).toBe(during)
    expect(approved?.settled).toBe(true)
    expect(approved?.origin).toMatchObject({ kind: "question", id: waiting?.id, action: "Approve" })
    expect((await readmeFrontmatter(f.ctx, await f.reload())).status).toBe("approved")
    expect(await openQuestion(f.ctx, await f.reload())).toBeNull()
    expect(await superseded(f)).toBe(false)
  })

test("the approval question shown for a Review stays answerable after the same Review opened again under a new id", async () => {
  const f = await shownReview()
  const opened = await open(f.ctx, f.task, "final")
  if (!opened.ok) throw new Error(opened.error.message)
  const approval = opened.data.chat_review.find((q) => q.item === undefined)
  if (!approval) throw new Error("Missing the approval question")
  const asked = await askQuestion(f.ctx, f.task, approval)
  if (!asked.ok) throw new Error(asked.error.message)
  expect(asked.data.question.gateId).toBe(f.shown.id)
  // The code moves and the Review opens again: a new id, the first one kept among its earlier ids.
  f.commitCode()
  const again = await ensureFinalReview(f.ctx, f.task)
  expect(again?.id).not.toBe(f.shown.id)
  expect(again?.earlier).toContain(f.shown.id)
  const waiting = await openQuestion(f.ctx, f.task)
  expect(waiting?.id).toBe(asked.data.question.id)
  const choice = approval.choices.findIndex((c) => c.label === "Approve")
  const answered = await postQuestionAnswer(f.ctx, f.id, { id: waiting?.id, choice })
  expect(answered.ok, JSON.stringify(answered)).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  const approved = await readGate(f.ctx, f.task)
  expect(approved?.id).toBe(again?.id)
  expect(approved?.decision).toBe("approved")
  expect(approved?.by).toBe("cockpit")
  // The record says which opening the question was asked on.
  expect(approved?.approvedOn).toBe(f.shown.id)
  expect(await openQuestion(f.ctx, await f.reload())).toBeNull()
})

for (const [label, ship] of [
  ["Approve", "only"],
  ["Approve and open a pull request", "pull-request"],
] as const)
  test(`"${label}" on the approval question's App card in the person's review closes the task at once, with no agent running`, async () => {
    // No `gh` on this PATH: where the card offers a pull request, opening it is tried and says why not.
    const f = await shownReview({ PATH: "/no-gh-on-this-path" })
    const opened = await open(f.ctx, f.task, "final")
    if (!opened.ok) throw new Error(opened.error.message)
    const approval = opened.data.chat_review.find((q) => q.item === undefined)
    if (!approval) throw new Error("Missing the approval question")
    // The card as it reads where a pull request can open.
    const choices = [
      { label: "Approve" },
      { label: "Approve and open a pull request" },
      { label: "Request changes" },
    ]
    const asked = await askQuestion(f.ctx, f.task, { ...approval, choices })
    if (!asked.ok) throw new Error(asked.error.message)
    const choice = choices.findIndex((c) => c.label === label)
    // No agent moves from here on.
    const answered = await postQuestionAnswer(f.ctx, f.id, { id: asked.data.question.id, choice })
    expect(answered.ok, JSON.stringify(answered)).toBe(true)
    expect((await f.reload()).stage).toBe("shipped")
    const approved = await readGate(f.ctx, f.task)
    expect(approved?.id).toBe(f.shown.id)
    expect(approved?.decision).toBe("approved")
    expect(approved?.by).toBe("cockpit")
    expect(approved?.settled).toBe(true)
    expect((await readmeFrontmatter(f.ctx, await f.reload())).status).toBe("verified")
    const record = await readShipRecord(f.ctx, f.task)
    expect(record?.choice).toBe(ship)
    if (ship === "pull-request") {
      expect(record?.state).toBe("failed")
      expect(record?.error).toContain("gh is not installed")
    }
    expect(await openQuestion(f.ctx, await f.reload())).toBeNull()
    // An agent that was still running meets the ship step; nothing moves the task again.
    expect((await shipVerb(f.ctx)).ok).toBe(true)
    await shipVerb(f.ctx)
    expect((await readmeFrontmatter(f.ctx, f.task)).stage).toBe("shipped")
    const events = await readEvents(f.ctx, f.task)
    expect(
      events.filter((event) => event.event === "gate_decided" && event.target === "final"),
    ).toHaveLength(1)
    expect(events.filter((event) => event.event === "task_shipped")).toHaveLength(1)
    expect(await superseded(f)).toBe(false)
  })

test("an item question of an earlier opening, and one of an id the Review never had, are over once the Review opened again", async () => {
  const f = await shownReview()
  const opened = await open(f.ctx, f.task, "final")
  if (!opened.ok) throw new Error(opened.error.message)
  const approval = opened.data.chat_review.find((q) => q.item === undefined)
  if (!approval) throw new Error("Missing the approval question")
  const asked = await askQuestion(f.ctx, f.task, approval)
  if (!asked.ok) throw new Error(asked.error.message)
  f.commitCode()
  await ensureFinalReview(f.ctx, f.task)
  const path = join(f.task.runtimeDir, "question.json")
  const stored = JSON.parse(await f.ctx.fs.readFile(path))
  for (const changed of [{ item: "verify:confirm:done:1" }, { gateId: "never-this-review" }]) {
    await f.ctx.fs.writeFile(path, JSON.stringify({ ...stored, ...changed }))
    expect(await openQuestion(f.ctx, f.task)).toBeNull()
    const choice = approval.choices.findIndex((c) => c.label === "Approve")
    expect((await postQuestionAnswer(f.ctx, f.id, { id: stored.id, choice })).ok).toBe(false)
    expect((await readGate(f.ctx, f.task))?.decision).toBe("pending")
  }
})

test("a question of another Review's gate does not approve the review reopened for a recheck", async () => {
  const f = await shownReview()
  const opened = await open(f.ctx, f.task, "final")
  if (!opened.ok) throw new Error(opened.error.message)
  const approval = opened.data.chat_review.find((q) => q.item === undefined)
  if (!approval) throw new Error("Missing the approval question")
  const asked = await askQuestion(f.ctx, f.task, approval)
  if (!asked.ok) throw new Error(asked.error.message)
  expect((await verifyVerbCmd(f.ctx, "recheck")).ok).toBe(true)
  // The question names a gate this Review never was.
  const path = join(f.task.runtimeDir, "question.json")
  const stored = JSON.parse(await f.ctx.fs.readFile(path))
  await f.ctx.fs.writeFile(path, JSON.stringify({ ...stored, gateId: "another-review" }))
  const choice = approval.choices.findIndex((c) => c.label === "Approve")
  const refused = await postQuestionAnswer(f.ctx, f.id, { id: stored.id, choice })
  expect(refused.ok).toBe(false)
  expect((await readGate(f.ctx, f.task))?.decision).toBe("pending")
  expect((await f.reload()).stage).toBe("verify")
})

test("the record names the commit of the last judgement that passed, never one a judge was only handed", async () => {
  const f = await shownReview()
  // The pass was given at `head`. The task commits once more and its recheck hands a judge that
  // commit; it has not ruled when the person approves.
  f.commitCode()
  await f.recordChecks()
  const handed = await verifyVerbCmd(f.ctx, "recheck")
  expect(handed.ok && typeof handed.data.assignment).toBe("string")
  const unfinished = await readAssignment(f.ctx, await f.reload())
  expect(unfinished?.head).toBe("head-1")
  expect(unfinished?.result).toBeUndefined()
  expect((await postGate(f.ctx, f.id, f.approve)).ok).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  const closing = JSON.parse(await f.ctx.fs.readFile(join(f.task.runtimeDir, "closing-ready.json")))
  expect(closing.closing.status).toBe("approved")
  expect(closing.pass).toMatchObject({ stands: false, commit: "head", after: 1 })
  expect(await readClosedPass(f.ctx, f.task)).toEqual({ stands: false, commit: "head", after: 1 })
  const review = await f.ctx.fs.readFile(join(f.task.dir, "03-verify.md"))
  expect(review).toContain("passed on commit head; ")
  expect(review).not.toContain("passed on commit head-1")
})

test("with no judgement that ever passed, the record names no checked commit", async () => {
  const f = await shownReview()
  expect((await verifyVerbCmd(f.ctx, "recheck")).ok).toBe(true)
  // The only receipt is one a judge was handed and never ruled on, and no earlier round is on record.
  const receipt = await readAssignment(f.ctx, await f.reload())
  if (!receipt) throw new Error("Missing receipt")
  const { result: _result, withdrawn: _withdrawn, proof: _proof, ...handed } = receipt
  await f.ctx.fs.writeFile(
    join(f.task.runtimeDir, "verification.json"),
    JSON.stringify({ ...handed, id: "handed-only" }),
  )
  const log = join(f.task.dir, "agents/03-verify.md")
  await f.ctx.fs.writeFile(
    log,
    (await f.ctx.fs.readFile(log)).replaceAll("**Result:** pass", "**Result:** fail"),
  )
  expect((await postGate(f.ctx, f.id, f.approve)).ok).toBe(true)
  expect(await readClosedPass(f.ctx, f.task)).toEqual({
    stands: false,
    commit: null,
    after: 0,
    code: false,
  })
})

test("a recheck that did not finish closes as approved even while the earlier pass is still on record", async () => {
  const f = await shownReview()
  const judged = (await readAssignment(f.ctx, f.task))?.head
  if (!judged) throw new Error("Missing judged commit")
  // The review was reopened with the pass untouched (something an agent can settle was open).
  const moved = await reopenVerify(f.ctx, f.task)
  expect(moved?.ok).toBe(true)
  expect((await reviewStanding(f.ctx, await f.reload())).passStands).toBe(true)
  expect((await postGate(f.ctx, f.id, f.approve)).ok).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  expect((await readmeFrontmatter(f.ctx, await f.reload())).status).toBe("approved")
  const closing = JSON.parse(await f.ctx.fs.readFile(join(f.task.runtimeDir, "closing-ready.json")))
  expect(closing.closing.status).toBe("approved")
  const review = await f.ctx.fs.readFile(join(f.task.dir, "03-verify.md"))
  expect(review).toContain(`passed on commit ${judged.slice(0, 7)}; `)
})

test("while the agents check a newer commit, an approval on GitHub of the one before is refused", async () => {
  const f = await shownReview()
  await recheckAfterChange(f)
  const refused = await record(f.ctx, await f.reload(), "approved", onGitHub("head"))
  expect(!refused.ok && refused.error.message).toContain("the change moved since (head-1)")
  expect((await readGate(f.ctx, f.task))?.decision).toBe("pending")
  expect((await record(f.ctx, await f.reload(), "approved", onGitHub("head-1"))).ok).toBe(true)
  expect(await readGate(f.ctx, f.task)).toMatchObject({
    approvedDuring: "verify",
    outside: { login: "ada", revision: "head-1" },
  })
})

for (const during of ["review", "recheck"] as const)
  test(`an approval on GitHub covers the commit it names, wherever a commit lands while it is saved in ${during}`, async () => {
    const outcomes = new Set<string>()
    for (let reads = 1, moved = true; moved; reads++) {
      const f = await shownReview()
      if (during === "recheck") await recheckAfterChange(f)
      const approvedCommit = during === "recheck" ? "head-1" : "head"
      const task = await f.reload()
      const { run } = f.ctx.git
      let seen = 0
      f.ctx.git.run = async (cwd, args, options) => {
        const answer = await run(cwd, args, options)
        // Another session commits right after this reading of the checkout's commit.
        if (args.join(" ") === "rev-parse HEAD" && ++seen === reads) f.commitCode()
        return answer
      }
      const saved = await saveDecision(f.ctx, task, "approved", onGitHub(approvedCommit))
      moved = seen >= reads
      const gate = await readGate(f.ctx, f.task)
      outcomes.add(saved.ok ? "saved" : "refused")
      if (saved.ok) expect(gate?.approvedHead).toBe(approvedCommit)
      else expect(gate?.decision).toBe("pending")
    }
    expect([...outcomes]).toContain("saved")
  })

test("an approval on GitHub is not taken while git cannot say which commit is here", async () => {
  for (const recheck of [false, true]) {
    const f = await shownReview()
    if (recheck) await recheckAfterChange(f)
    const task = await f.reload()
    const { run } = f.ctx.git
    f.ctx.git.run = async (cwd, args, options) =>
      args.join(" ") === "rev-parse HEAD"
        ? { code: 128, stdout: "", stderr: "fatal: index file corrupt" }
        : run(cwd, args, options)
    const refused = await record(f.ctx, task, "approved", onGitHub("head"))
    expect(refused).toMatchObject({ ok: false, error: { code: "review_pending" } })
    expect((await readGate(f.ctx, f.task))?.decision).toBe("pending")
  }
})

/** The process stops once the approval is saved as settled, before the task closes. */
async function cutOffAtClosing(f: Awaited<ReturnType<typeof shownReview>>) {
  const { atomicWrite } = f.ctx.fs
  f.ctx.fs.atomicWrite = async (path, text, options) => {
    if (path.endsWith("closing-pending")) throw new Error("stopped")
    return atomicWrite(path, text, options)
  }
  expect((await record(f.ctx, await f.reload(), "approved", { by: "cockpit" })).ok).toBe(true)
  f.ctx.fs.atomicWrite = atomicWrite
  const cut = await readGate(f.ctx, f.task)
  expect(cut).toMatchObject({ decision: "approved", settled: true })
  expect((await f.reload()).stage).toBe("verify")
  return cut
}

const closedOnce = async (f: Awaited<ReturnType<typeof shownReview>>, id: string | undefined) => {
  expect((await f.reload()).stage).toBe("shipped")
  expect(await readGate(f.ctx, f.task)).toMatchObject({ id, decision: "approved", settled: true })
  expect(await superseded(f)).toBe(false)
  const events = await readEvents(f.ctx, f.task)
  expect(events.filter((event) => event.event === "gate_decided")).toHaveLength(1)
  expect(events.filter((event) => event.event === "task_shipped")).toHaveLength(1)
}

for (const during of ["review", "recheck"] as const)
  test(`an approval cut off before the task closed in ${during} closes it as the App opens the task`, async () => {
    const f = await shownReview()
    if (during === "recheck") await recheckAfterChange(f)
    const cut = await cutOffAtClosing(f)
    // Whoever reads or opens the review first finds the approval, never a new review to approve.
    expect(await ensureFinalReview(f.ctx, await f.reload())).toEqual(cut)
    expect((await open(f.ctx, await f.reload(), "final")).ok).toBe(false)
    expect(await readGate(f.ctx, f.task)).toEqual(cut)
    const detail = await taskDetail(f.ctx, f.id, { proofFiles: false })
    expect(detail.ok && detail.data.stage).toBe("shipped")
    await closedOnce(f, cut?.id)
  })

test("an approval saved and not applied at all closes the task as the App starts", async () => {
  const f = await shownReview()
  expect((await saveDecision(f.ctx, f.task, "approved", { by: "cockpit" })).ok).toBe(true)
  await warmTasks(f.ctx)
  await closedOnce(f, f.shown.id)
})

test("an approval the App cannot apply yet stays, and the task still opens", async () => {
  const f = await shownReview()
  const cut = await cutOffAtClosing(f)
  const { atomicWrite } = f.ctx.fs
  let tries = 0
  f.ctx.fs.atomicWrite = async (path, text, options) => {
    if (path.endsWith("closing-pending") && ++tries) throw new Error("disk full")
    return atomicWrite(path, text, options)
  }
  const stage = async () => {
    const detail = await taskDetail(f.ctx, f.id, { proofFiles: false })
    return detail.ok ? detail.data.stage : detail.error
  }
  expect(await stage()).toBe("verify")
  // A page that reads the task again and again does not try each time.
  expect(await stage()).toBe("verify")
  expect(tries).toBe(1)
  expect(await readGate(f.ctx, f.task)).toEqual(cut)
  f.ctx.fs.atomicWrite = atomicWrite
  f.clock.set(f.clock.now() + 60_000)
  expect(await stage()).toBe("shipped")
  await closedOnce(f, cut?.id)
})

test("an approval saved during a recheck claims no pass, also when the recheck passes before it is applied", async () => {
  const f = await shownReview()
  expect((await reopenVerify(f.ctx, f.task))?.ok).toBe(true)
  const { gateId, revision } = f.approve
  const saved = await saveDecision(f.ctx, f.task, "approved", { by: "cockpit", gateId, revision })
  expect(saved.ok).toBe(true)
  await appendEvent(f.ctx, f.task, { event: "verify_result", passed: true, iteration: 2 })
  const gate = await readGate(f.ctx, f.task)
  if (gate?.approvedDuring === undefined) throw new Error("Not approved during a recheck")
  expect((await settle(f.ctx, await f.reload(), gate, { app: true })).ok).toBe(true)
  expect((await readmeFrontmatter(f.ctx, await f.reload())).status).toBe("approved")
})

for (const ship of ["pull-request", "commands"] as const)
  test(`the "${ship}" choice sent with an approval during a recheck is run at once`, async () => {
    // No `gh` on this PATH: opening a pull request is tried as the click tries it, and says why not.
    const f = await shownReview({ PATH: "/no-gh-on-this-path" })
    await recheckAfterChange(f)
    const saved = await postGate(f.ctx, f.id, { ...f.approve, ship })
    expect(saved.ok, JSON.stringify(saved)).toBe(true)
    expect((await f.reload()).stage).toBe("shipped")
    const approved = await readGate(f.ctx, f.task)
    expect(approved?.approvedDuring).toBe("verify")
    expect(approved?.ship).toBe(ship)
    const record = await readShipRecord(f.ctx, f.task)
    expect(record?.choice).toBe(ship)
    if (ship === "pull-request") {
      expect(record?.state).toBe("failed")
      expect(record?.error).toContain("gh is not installed")
      if (!saved.ok) throw new Error(saved.error.message)
      expect(String((saved.data as { prError?: string }).prError)).toContain("gh is not installed")
    }
  })

test("a page read that began in Review opens no new Review once the task is back in Verify, and Approve from that page closes the task", async () => {
  const f = await shownReview()
  // The page loaded the task in Review; the code moves and the agent's recheck takes the gate lock first.
  const ran = beforeGateLock(f, () => recheckAfterChange(f))
  const page = await taskDetail(f.ctx, f.id, { proofFiles: false })
  expect(page.ok).toBe(true)
  expect(ran()).toBe(true)
  expect((await f.reload()).stage).toBe("verify")
  // The same holds for any reader that still holds the task as it was in Review: the gate the
  // person saw stays open while Verify rechecks.
  await ensureFinalReview(f.ctx, f.task)
  const open = await readGate(f.ctx, f.task)
  expect(open?.id).toBe(f.shown.id)
  expect(open?.decision).toBe("pending")
  expect(open?.settled).toBeUndefined()
  const saved = await postGate(f.ctx, f.id, f.approve)
  expect(saved.ok, JSON.stringify(saved)).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  const approved = await readGate(f.ctx, f.task)
  expect(approved?.id).toBe(f.shown.id)
  expect(approved?.approvedDuring).toBe("verify")
  expect(approved?.settled).toBe(true)
  expect(await superseded(f)).toBe(false)
})

test("an approved final gate found at Verify without its recheck mark closes the task too: no approval is retired", async () => {
  const f = await shownReview()
  expect((await saveDecision(f.ctx, f.task, "approved", { ...f.approve, by: "cockpit" })).ok).toBe(
    true,
  )
  const approved = await readGate(f.ctx, f.task)
  if (!approved) throw new Error("Missing approval")
  expect(approved.approvedDuring).toBeUndefined()
  // The review reopened for a recheck under a saved approval, with no recheck mark on the gate.
  await appendEvent(f.ctx, f.task, { event: "verify_reopened", from: "verify", to: "verify" })
  const applied = await settle(f.ctx, await f.reload(), approved, { app: true })
  expect(applied.ok, JSON.stringify(applied)).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  expect((await readmeFrontmatter(f.ctx, await f.reload())).status).toBe("approved")
  expect((await readGate(f.ctx, f.task))?.settled).toBe(true)
  expect(await superseded(f)).toBe(false)
})

test("the approval covers the head at the click: a commit made before a later settlement is a change since the approval", async () => {
  const f = await shownReview()
  // The person approves with the branch one commit beyond what the judge read.
  f.commitCode()
  expect((await saveDecision(f.ctx, f.task, "approved", { ...f.approve, by: "cockpit" })).ok).toBe(
    true,
  )
  const approved = await readGate(f.ctx, f.task)
  if (!approved) throw new Error("Missing approval")
  expect(approved.approvedHead).toBe("head-1")
  // The App was cut off before it applied the approval; the agent commits once more, then applies it.
  f.commitCode()
  expect((await settle(f.ctx, f.task, approved)).ok).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  const landing = JSON.parse(await f.ctx.fs.readFile(join(f.task.runtimeDir, "landing.json")))
  expect(landing.approvedHead).toBe("head-1")
  // What the judge read is named beside it.
  expect(await f.ctx.fs.readFile(join(f.task.dir, "03-verify.md"))).toContain(
    "passed on commit head; the code changed since",
  )
  // The task's payload says the same as a field: the commit the passes were given on and how many
  // commits followed it up to the approved head (the one made after the approval is not counted).
  const shipped = await taskDetail(f.ctx, f.id, { proofFiles: false })
  expect(shipped.ok && shipped.data.closing?.pass).toEqual({
    stands: false,
    commit: "head",
    after: 1,
  })
})

test("a task closed on the code the judge passed says the pass stands", async () => {
  const f = await shownReview()
  expect((await postGate(f.ctx, f.id, f.approve)).ok).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  const shipped = await taskDetail(f.ctx, f.id, { proofFiles: false })
  expect(shipped.ok && shipped.data.closing?.pass).toEqual({ stands: true, commit: null, after: 0 })
})

test("whoever applies an approval that chose a pull request opens it: the agent's wait as the App would", async () => {
  // No `gh` on this PATH: the opening is tried as the click tries it, and says why not.
  const f = await shownReview({ PATH: "/no-gh-on-this-path" })
  // The App wrote the choice and saved the approval, and was cut off before applying it.
  await writeShipRecord(f.ctx, f.task, { choice: "pull-request", state: "opening" })
  expect((await saveDecision(f.ctx, f.task, "approved", { ...f.approve, by: "cockpit" })).ok).toBe(
    true,
  )
  const waited = await wait(f.ctx, f.task)
  expect(waited.ok, JSON.stringify(waited)).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  const tried = await readShipRecord(f.ctx, f.task)
  expect(tried?.choice).toBe("pull-request")
  expect(tried?.state).toBe("failed")
  expect(tried?.error).toContain("gh is not installed")
})

test("an opening that lost to another never writes failed over an open pull request", async () => {
  const f = await shownReview({ PATH: "/no-gh-on-this-path" })
  await writeShipRecord(f.ctx, f.task, { choice: "pull-request", state: "opening" })
  expect((await postGate(f.ctx, f.id, f.approve)).ok).toBe(true)
  expect((await readShipRecord(f.ctx, f.task))?.state).toBe("failed")
  // Another route opened it meanwhile: its record stands whatever a later attempt meets.
  const open = {
    choice: "pull-request",
    state: "open",
    url: "https://example.invalid/pull/1",
  } as const
  await writeShipRecord(f.ctx, f.task, open)
  expect(await openChosenPullRequest(f.ctx, await f.reload())).toBeNull()
  expect((await postGate(f.ctx, f.id, { ...f.approve, ship: "pull-request" })).ok).toBe(true)
  expect(await readShipRecord(f.ctx, f.task)).toMatchObject(open)
})

test("the header's Approve and create PR saves and closes when gh is missing; the pull request is recorded as not opened", async () => {
  const f = await shownReview({ PATH: "/no-gh-on-this-path" })
  const pushes: string[][] = []
  const run = f.ctx.git.run
  f.ctx.git.run = async (root, args, options) => {
    if (args[0] === "push") pushes.push(args)
    return run(root, args, options)
  }
  const saved = await postGate(f.ctx, f.id, { ...f.approve, ship: "pull-request" })
  expect(saved.ok, JSON.stringify(saved)).toBe(true)
  if (!saved.ok) throw new Error(saved.error.message)
  expect(saved.data.decision).toBe("approved")
  expect(String((saved.data as { prError?: string }).prError)).toContain("gh is not installed")
  expect((await f.reload()).stage).toBe("shipped")
  const approved = await readGate(f.ctx, f.task)
  expect(approved?.decision).toBe("approved")
  expect(approved?.by).toBe("cockpit")
  expect(approved?.settled).toBe(true)
  const record = await readShipRecord(f.ctx, f.task)
  expect(record?.choice).toBe("pull-request")
  expect(record?.state).toBe("failed")
  expect(record?.error).toContain("gh is not installed")
  const events = await readEvents(f.ctx, f.task)
  expect(
    events.filter((event) => event.event === "gate_decided" && event.target === "final"),
  ).toHaveLength(1)
  expect(events.filter((event) => event.event === "task_shipped")).toHaveLength(1)
  expect(pushes).toEqual([])
  // A second click is no error and opens nothing.
  expect((await postGate(f.ctx, f.id, { ...f.approve, ship: "pull-request" })).ok).toBe(true)
  expect((await readShipRecord(f.ctx, f.task))?.state).toBe("failed")
  expect(pushes).toEqual([])
})

test("an approval saved while the agent asks for a recheck is found by it: the review is not reopened under it", async () => {
  const f = await shownReview()
  f.commitCode()
  expect((await reviewStanding(f.ctx, f.task)).recheck).toBe(true)
  const ran = beforeGateLock(f, async () => {
    const saved = await saveDecision(f.ctx, f.task, "approved", {
      by: "cockpit",
      gateId: f.shown.id,
      revision: f.shown.revision,
    })
    expect(saved.ok, JSON.stringify(saved)).toBe(true)
  })
  // The recheck gives way to the saved approval and names the move that applies it.
  const recheck = await verifyVerbCmd(f.ctx, "recheck")
  expect(ran()).toBe(true)
  expect(recheck.ok).toBe(false)
  expect(JSON.stringify(recheck)).toContain("qualitylayer next")
  expect((await f.reload()).stage).toBe("verify")
  expect((await readGate(f.ctx, f.task))?.decision).toBe("approved")
  // The next move applies it.
  expect((await shipVerb(f.ctx)).ok).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  expect((await readGate(f.ctx, f.task))?.id).toBe(f.shown.id)
  expect(await superseded(f)).toBe(false)
})

test("an approval applied while the agent asks for a recheck keeps the task shipped", async () => {
  const f = await shownReview()
  f.commitCode()
  const ran = beforeGateLock(f, async () => {
    const saved = await postGate(f.ctx, f.id, f.approve)
    expect(saved.ok, JSON.stringify(saved)).toBe(true)
    expect((await readmeFrontmatter(f.ctx, f.task)).stage).toBe("shipped")
  })
  // The recheck read the task while the person reviewed it; whatever it answers, nothing moves.
  await verifyVerbCmd(f.ctx, "recheck")
  expect(ran()).toBe(true)
  expect((await readmeFrontmatter(f.ctx, f.task)).stage).toBe("shipped")
  expect((await readGate(f.ctx, f.task))?.settled).toBe(true)
  expect(await superseded(f)).toBe(false)
})

test("Approve from a page that shows a Review closed without a recheck opens it again and saves", async () => {
  const f = await shownReview()
  // The gate was closed while the task stayed in Review, and no page has read the task since.
  await invalidateGate(f.ctx, f.task)
  expect((await readGate(f.ctx, f.task))?.settled).toBe(true)
  const saved = await postGate(f.ctx, f.id, f.approve)
  expect(saved.ok, JSON.stringify(saved)).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  const approved = await readGate(f.ctx, f.task)
  expect(approved?.decision).toBe("approved")
  expect(approved?.approvedOn).toBe(f.shown.id)
})

test("each Review identity keeps the head it showed; the approval still covers the head at the click", async () => {
  const f = await shownReview()
  expect(f.shown.head).toBe("head")
  f.commitCode()
  const second = await ensureFinalReview(f.ctx, f.task)
  expect(second?.head).toBe("head-1")
  expect(second?.earlierHeads).toEqual({ [f.shown.id]: "head" })
  f.commitCode()
  // The person approves on the page that still shows the first Review.
  expect((await record(f.ctx, f.task, "approved", { ...f.approve, by: "cockpit" })).ok).toBe(true)
  const approved = await readGate(f.ctx, f.task)
  expect(approved?.approvedOn).toBe(f.shown.id)
  // For the record: what that page showed. The approval covers the code as it stood at the click.
  expect(approved?.shownHead).toBe("head")
  expect(approved?.approvedHead).toBe("head-2")
  expect(approved?.earlierHeads).toEqual({ [f.shown.id]: "head" })
})

test("an approval from an earlier opening says which Review the person had on screen", async () => {
  const f = await shownReview()
  f.commitCode()
  const current = await ensureFinalReview(f.ctx, f.task)
  expect(current?.id).not.toBe(f.shown.id)
  expect((await postGate(f.ctx, f.id, f.approve)).ok).toBe(true)
  const approved = await readGate(f.ctx, f.task)
  expect(approved?.id).toBe(current?.id)
  expect(approved?.approvedOn).toBe(f.shown.id)
  const detail = await taskDetail(f.ctx, f.id, { proofFiles: false })
  if (!detail.ok) throw new Error(detail.error.message)
  expect(detail.data.gate?.approvedOn).toBe(f.shown.id)
})

test("code that moves between the pass being read and the closing record being written closes as approved", async () => {
  const f = await shownReview()
  const judged = (await readAssignment(f.ctx, f.task))?.head
  if (!judged) throw new Error("Missing judged commit")
  // The task's own code moves once the closing has read the pass and refreshed the pages.
  const atomicWrite = f.ctx.fs.atomicWrite.bind(f.ctx.fs)
  let moved = false
  f.ctx.fs.atomicWrite = async (path, data, options) => {
    await atomicWrite(path, data, options)
    if (!moved && path.endsWith("closing-pending")) {
      moved = true
      f.commitCode()
    }
  }
  const saved = await postGate(f.ctx, f.id, f.approve)
  expect(saved.ok, JSON.stringify(saved)).toBe(true)
  expect(moved).toBe(true)
  expect((await f.reload()).stage).toBe("shipped")
  expect((await readmeFrontmatter(f.ctx, await f.reload())).status).toBe("approved")
  const closing = JSON.parse(await f.ctx.fs.readFile(join(f.task.runtimeDir, "closing-ready.json")))
  expect(closing.closing.status).toBe("approved")
  const shipped = JSON.parse(await f.ctx.fs.readFile(join(f.task.runtimeDir, "ship.json")))
  expect(shipped.closing.status).toBe("approved")
  const said = `passed on commit ${judged.slice(0, 7)}; the code changed since`
  const review = await f.ctx.fs.readFile(join(f.task.dir, "03-verify.md"))
  expect(review).toContain(said)
  for (const text of [review, await f.ctx.fs.readFile(bodyFilePath(f.task))])
    expect(text).not.toMatch(/points? pass( ·|$)/m)
})

test("a Review opened before reviews had ids is still approved from the page that shows it", async () => {
  const f = await shownReview()
  // The gate as an earlier version wrote it: its opening time was its identity.
  await f.ctx.fs.writeFile(
    join(f.task.runtimeDir, "gate.json"),
    JSON.stringify({ target: "final", opened: 1731000000000, decision: "pending" }),
  )
  const before = await taskDetail(f.ctx, f.id, { proofFiles: false })
  if (!before.ok) throw new Error(before.error.message)
  const migrated = await readGate(f.ctx, f.task)
  expect(migrated?.finalReview).toBeDefined()
  const saved = await postGate(f.ctx, f.id, { decision: "approved", gateId: "1731000000000" })
  expect(saved.ok, JSON.stringify(saved)).toBe(true)
  expect((await readGate(f.ctx, f.task))?.decision).toBe("approved")
})

test("every Review identity the task showed still approves it, however often the Review was refreshed", async () => {
  const f = await shownReview()
  const ids = [f.shown.id]
  for (let i = 0; i < 30; i++) {
    f.commitCode()
    const refreshed = await ensureFinalReview(f.ctx, f.task)
    if (!refreshed?.id) throw new Error("Missing refreshed Review")
    ids.push(refreshed.id)
  }
  expect(new Set(ids).size).toBe(31)
  const current = await readGate(f.ctx, f.task)
  expect(current?.earlier).toEqual(ids.slice(0, -1))
  const saved = await postGate(f.ctx, f.id, f.approve)
  expect(saved.ok, JSON.stringify(saved)).toBe(true)
  expect((await readGate(f.ctx, f.task))?.decision).toBe("approved")
  // An identity this task never showed is still no approval of it.
  const other = await shownReview()
  const refused = await postGate(other.ctx, other.id, { ...other.approve, gateId: "no-such-gate" })
  expect(refused.ok).toBe(false)
})

test("typed outcome source status follows the displayed owned code and checked basis without parsing verdict text", async () => {
  const f = await legacyReview()
  const before = await taskDetail(f.ctx, f.id, { proofFiles: false })
  if (!before.ok) throw new Error(before.error.message)
  expect(before.data.reviewEvidence?.current).toBe(true)
  f.commitCode()
  const changed = await taskDetail(f.ctx, f.id, { proofFiles: false })
  if (!changed.ok) throw new Error(changed.error.message)
  expect(changed.data.reviewEvidence?.current).toBe(false)
  expect(changed.data.reviewEvidence?.checkedCode).toBe(before.data.reviewEvidence?.checkedCode)
  expect(changed.data.reviewEvidence?.currentCode).not.toBe(before.data.reviewEvidence?.currentCode)
})

test("adding typed source metadata preserves an already saved approval on the same review", async () => {
  const f = await legacyReview()
  await ensureFinalReview(f.ctx, f.task)
  expect(
    (await saveDecision(f.ctx, f.task, "approved", { ...(await f.body()), by: "cockpit" })).ok,
  ).toBe(true)
  const old = await readGate(f.ctx, f.task)
  if (!old?.finalReview) throw new Error("Missing saved snapshot")
  delete old.finalReview.code
  delete old.finalReview.basis
  await f.ctx.fs.atomicWrite(join(f.task.runtimeDir, "gate.json"), JSON.stringify(old))
  const migrated = await ensureFinalReview(f.ctx, f.task)
  expect(migrated?.id).toBe(old.id)
  expect(migrated?.decision).toBe("approved")
  expect(typeof migrated?.finalReview?.code).toBe("string")
  expect((await readEvents(f.ctx, f.task)).some((event) => event.event === "gate_superseded")).toBe(
    false,
  )
})

test("one explicit final approval retains pending feedback as notes without silently requesting changes", async () => {
  const f = await legacyReview()
  await ensureFinalReview(f.ctx, f.task)
  await addAnswers(f.ctx, f.task, [
    {
      doc: "final",
      item: "verify:confirm:done:1",
      kind: "change",
      remark: "Please consider this as a separate follow-up.",
    },
  ])
  expect(await approvalWouldAskChanges(f.ctx, f.task)).toBe(false)
  const result = await postGate(f.ctx, f.id, await f.body())
  expect(result.ok, JSON.stringify(result)).toBe(true)
  if (!result.ok) throw new Error(result.error.message)
  expect(result.data.decision).toBe("approved")
  expect((await f.reload()).stage).toBe("shipped")
  expect(
    (await readComments(f.ctx, f.task)).some(
      (comment) =>
        comment.delivered && comment.remark === "Please consider this as a separate follow-up.",
    ),
  ).toBe(true)
})

for (const failure of ["before publication", "after publication"] as const)
  test(`a saved approval whose closing failed ${failure} is taken up again, also after the code moved and a page read`, async () => {
    const f = await verifyFixture()
    await f.judge()
    await writeAgentVerify(f)
    let task = await f.reload()
    const first = await ensureFinalReview(f.ctx, task)
    if (!first) throw new Error("Missing first Review")
    expect(
      (
        await saveDecision(f.ctx, task, "approved", {
          gateId: first.id,
          revision: first.revision,
        })
      ).ok,
    ).toBe(true)
    const approved = await readGate(f.ctx, task)
    if (!approved) throw new Error("Missing first approval")
    const write = f.ctx.fs.atomicWrite
    let refused = false
    f.ctx.fs.atomicWrite = async (path, content, options) => {
      if (!refused && path.endsWith("/ship.json")) {
        refused = true
        if (failure === "after publication") await write(path, content, options)
        throw new Error("Synthetic publication failure")
      }
      return write(path, content, options)
    }
    expect((await settle(f.ctx, task, approved, { app: true })).ok).toBe(false)
    const oldClosing = JSON.parse(
      await f.ctx.fs.readFile(join(task.runtimeDir, "closing-ready.json")),
    )
    expect(oldClosing.closing.status).toBe("verified")
    f.commitCode()
    task = await f.reload()
    expect((await readmeFrontmatter(f.ctx, task)).stage).toBe("shipped")
    expect(task.stage).toBe("verify")
    // A page read does not replace the saved approval with a new Review to approve.
    const read = await ensureFinalReview(f.ctx, task)
    expect(read?.id).toBe(approved.id)
    expect(read?.decision).toBe("approved")
    expect(await f.ctx.fs.exists(join(task.runtimeDir, "closing-pending"))).toBe(true)
    expect(
      JSON.parse(await f.ctx.fs.readFile(join(task.runtimeDir, "closing-ready.json"))),
    ).toEqual(oldClosing)
    expect((await readEvents(f.ctx, task)).some((event) => event.event === "gate_superseded")).toBe(
      false,
    )
    // The closing is taken up again without a second approval.
    const again = await settle(f.ctx, task, approved, { app: true })
    expect(again.ok, JSON.stringify(again)).toBe(true)
    expect((await f.reload()).stage).toBe("shipped")
    expect((await readGate(f.ctx, task))?.settled).toBe(true)
    expect(await f.ctx.fs.exists(join(task.runtimeDir, "ship.json"))).toBe(true)
    expect(await f.ctx.fs.exists(join(task.runtimeDir, "closing-pending"))).toBe(false)
  })

test("App evidence uses combined source authority after a reviewer test commit, but not changed production or a noncombined verdict", async () => {
  const repo = await tmpRepo()
  try {
    await runAgent(repo, "add a --version flag", { build: true, verify: [true], stopAt: "final" })
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const found = await resolveRepo(ctx)
    if (!found.ok) throw Error("Missing fixture repo")
    const row = (await listTasks(ctx, found.data)).find((t) => t.stage === "verify")
    if (!row) throw Error("No Review fixture")
    const task = await loadTask(ctx, found.data, row.slug)
    if (!task) throw Error("Missing task")
    const assignment = await readAssignment(ctx, task)
    expect(assignment?.combined).toBe(true)
    if (!assignment) throw Error("No assignment")
    const id = `${task.repoId}~${task.slug}`
    await mkdir(join(repo.repo, "tests"), { recursive: true })
    await writeFile(join(repo.repo, "tests/reviewer-extra.test.ts"), "// Reviewer regression.\n")
    await repo.git(["add", "tests/reviewer-extra.test.ts"])
    await repo.git(["commit", "--quiet", "-m", "test: reviewer proof"])
    await recordSliceCommit(ctx, task, (await repo.git(["rev-parse", "HEAD"])).trim())
    const shown = await taskDetail(ctx, id, { proofFiles: false })
    expect(shown.ok).toBe(true)
    if (!shown.ok) throw Error(shown.error.message)
    expect(shown.data.reviewEvidence?.checkedCode).not.toBe(shown.data.reviewEvidence?.currentCode)
    expect(shown.data.reviewEvidence?.current).toBe(true)
    await ctx.fs.writeFile(
      join(task.runtimeDir, "verification.json"),
      JSON.stringify({ ...assignment, combined: false }),
    )
    const legacy = await taskDetail(ctx, id, { proofFiles: false })
    expect(legacy.ok).toBe(true)
    if (!legacy.ok) throw Error(legacy.error.message)
    expect(legacy.data.reviewEvidence?.current).toBe(false)
    await ctx.fs.writeFile(join(task.runtimeDir, "verification.json"), JSON.stringify(assignment))
    const main = join(repo.repo, "src/main.ts")
    await writeFile(
      main,
      `${await readFile(main, "utf8")}\nexport const laterProductionChange = true;\n`,
    )
    await repo.git(["add", "src/main.ts"])
    await repo.git(["commit", "--quiet", "-m", "change: production after review"])
    await recordSliceCommit(ctx, task, (await repo.git(["rev-parse", "HEAD"])).trim())
    const changed = await taskDetail(ctx, id, { proofFiles: false })
    expect(changed.ok).toBe(true)
    if (!changed.ok) throw Error(changed.error.message)
    expect(changed.data.reviewEvidence?.current).toBe(false)
  } finally {
    repo.cleanup()
  }
})
