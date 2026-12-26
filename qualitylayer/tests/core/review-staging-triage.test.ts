import { afterAll, expect, test } from "bun:test"
import { join } from "node:path"
import { writeConfig } from "../../src/core/config.ts"
import { open, readGate, record } from "../../src/core/gate/gate.ts"
import { neededTasks, readNeeds, recordNeed, waitForNeed } from "../../src/core/need/need.ts"
import { brief, verifyVerbCmd } from "../../src/core/next.ts"
import { ensureDraftDescription } from "../../src/core/ship/closing-record.ts"
import { verificationCurrent } from "../../src/core/verification.ts"
import { FIXTURE_CARDS } from "../helpers/fixtures.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { verifyFixture, writeAgentVerify } from "../helpers/verifyFixture.ts"

const evidence: unknown[] = []
afterAll(async () => {
  const path = process.env.QUALITYLAYER_TEST_STAGING_TRIAGE_EVIDENCE
  if (path)
    await Bun.write(
      path,
      JSON.stringify(
        {
          scope:
            "In-memory source probes only; no command execution, real pushes/deployments, provider calls or live approvals",
          evidence,
        },
        null,
        2,
      ),
    )
})
test("a human staging check stays disclosed when the owner approves without pushing", async () => {
  const f = await verifyFixture(),
    calls: string[][] = [],
    run = f.ctx.git.run
  f.ctx.git.run = async (root, args) => {
    calls.push([...args])
    if (args[0] === "push") throw new Error("No pushes in this fixture")
    return run(root, args)
  }
  await f.judge()
  const task = await f.reload()
  await ensureDraftDescription(f.ctx, task)
  await writeAgentVerify(f)
  const path = join(task.dir, "agents/03-verify.md")
  await f.ctx.fs.writeFile(
    path,
    (await f.ctx.fs.readFile(path)).replace(
      "[PASS] done 1: the flag printed the version and exited 0",
      "[USER] done 1: Did you check the API on staging after the approved origin/dev validation push?",
    ),
  )
  const opened = await open(f.ctx, task, "final")
  expect(opened.ok, JSON.stringify(opened)).toBe(true)
  if (!opened.ok) throw new Error(opened.error.message)
  expect(opened.data.chat_review).toHaveLength(1)
  expect(opened.data.chat_review[0]?.item).toBeUndefined()
  const gate = await readGate(f.ctx, task)
  if (!gate) throw new Error("Missing fixture gate")
  expect(gate.decision).toBe("pending")
  expect(
    (
      await record(f.ctx, task, "approved", {
        by: "cockpit",
        gateId: gate.id,
        revision: gate.revision,
      })
    ).ok,
  ).toBe(true)
  expect(calls.some((args) => args[0] === "push")).toBe(false)
  evidence.push({
    case: "final-gate-negative-control",
    decision: (await readGate(f.ctx, task))?.decision,
    requiredHumanItem: "verify:confirm:done:1",
    pushCalls: 0,
    limit: "Approval is recorded; no staging push or human attestation is invented",
  })
})

test("a missing permission need defers immediately, retains one card scope and leaves other work available", async () => {
  const f = memCtx(),
    task = { runtimeDir: "/state/task", repoRoot: "/repo" }
  expect(
    (
      await recordNeed(f.ctx, task, {
        for: "T1",
        kind: "permission",
        words:
          "Permission for origin/dev staging validation. The user has not granted the required push.",
        steps: ["Grant only the named origin/dev staging prerequisite, or keep it blocked."],
      })
    ).ok,
  ).toBe(true)
  const start = f.clock.now()
  let beats = 0
  const waited = await waitForNeed(f.ctx, { ...task, stage: "verify" }, "T1", async () => {
    beats++
  })
  expect(waited.ok && waited.data).toMatchObject({ state: "deferred", until: "verify" })
  expect(f.clock.now()).toBe(start)
  expect(beats).toBe(0)
  const needs = await readNeeds(f.ctx, task)
  expect(neededTasks(needs).has("T1")).toBe(true)
  expect(neededTasks(needs).has("T2")).toBe(false)
  expect(needs[0]?.resolved).toBeNull()
  evidence.push({
    case: "missing-permission-action",
    what: needs[0]?.what,
    steps: needs[0]?.steps,
    wait: waited.ok ? waited.data : null,
    otherCardBlocked: neededTasks(needs).has("T2"),
  })
})

test("a captured staging environment blocker ends Verify at its question without an automatic judge loop", async () => {
  const f = await verifyFixture(),
    assigned = await f.judge(true, false)
  if (!assigned.ok) throw new Error(assigned.error.message)
  const path = String(assigned.data.record_in)
  await f.ctx.fs.writeFile(
    path,
    (await f.ctx.fs.readFile(path))
      .replaceAll("[PASS] scenario", "[MISSING] scenario")
      .replace(
        /- \[PASS\] done 1: [^\n]+/,
        "- [MISSING] done 1: environment: staging deployment awaits explicit permission — `evidence/it1-runtime.txt`",
      )
      .replaceAll(
        "all steps as expected",
        "environment: staging deployment awaits explicit permission",
      )
      .replace("**Result:** pass", "**Result:** fail"),
  )
  const reply = await verifyVerbCmd(f.ctx, "judge")
  expect(reply.ok, JSON.stringify(reply)).toBe(true)
  if (!reply.ok) throw new Error(reply.error.message)
  expect(reply.data.phase).toBe("verify")
  expect(reply.data.assignment).toBeUndefined()
  expect((await f.rounds()).judgeRuns).toBe(0)
  expect(await verificationCurrent(f.ctx, await f.reload())).toBe(false)
  const again = await brief(f.ctx, "verify")
  expect(again.ok && again.data.assignment).toBeUndefined()
  expect((await f.reload()).stage).toBe("verify")
  evidence.push({
    case: "staging-environment-unverified",
    phase: reply.data.phase,
    assignment: reply.data.assignment ?? null,
    judgeRuns: (await f.rounds()).judgeRuns,
    exit: reply.data.exit,
  })
})

test("recorded needs refuse secret values instead of treating them as a permission grant", async () => {
  const f = memCtx(),
    task = { runtimeDir: "/state/task", repoRoot: "/repo" }
  const refused = await recordNeed(f.ctx, task, {
    for: "T1",
    kind: "secret",
    words: "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
  })
  expect(refused.ok).toBe(false)
  expect(await readNeeds(f.ctx, task)).toEqual([])
})

test("candidate: a recorded staging release permission blocker ends Verify at its question instead of repeating validation", async () => {
  const release = FIXTURE_CARDS.replace(
    "#### T1",
    `### Slice 3: Deploy staging\n\nAfter this slice staging runs this commit.\n\n**Release:** yes\n\n- [ ] T4 Deploy staging\n\n**Validation:** automated: \`check-staging-version\`\n\n#### T1`,
  ).replace(
    "## Proof order",
    "#### T4\n- **Objective:** Deploy staging.\n- **Files:** `scripts/build.ts`\n- **Trivial:** the release validation checks it.\n- **Done when:**\n  - staging reports this commit\n  - verify: `check-staging-version`\n\n## Proof order",
  )
  const f = await verifyFixture(release)
  await writeConfig(f.ctx, { independentReview: { enabled: false } })
  const task = await f.reload()
  expect(
    (
      await recordNeed(f.ctx, task, {
        for: "T4",
        kind: "permission",
        words:
          "Permission for origin/dev staging deployment. The validation cannot observe a candidate that is not deployed.",
      })
    ).ok,
  ).toBe(true)
  await f.recordChecks()
  const first = await brief(f.ctx, "verify"),
    second = await brief(f.ctx, "verify")
  if (!first.ok || !second.ok) throw new Error("Fixture brief refused before the release blocker")
  evidence.push({
    case: "release-validation-preempts-human-need",
    phases: [first.data.phase, second.data.phase],
    instructions: first.data.instructions,
    then_do: first.data.then_do,
    need: (await readNeeds(f.ctx, task)).map((n) => ({ for: n.for, kind: n.kind, state: n.state })),
    finalApproval: "not supplied",
    execution: "none",
  })
  expect(first.data.phase).toBe("verify")
  expect(first.data.exit).toMatchObject({ reason: "release_wait" })
  expect(second.data.assignment).toBeUndefined()
  expect(await verificationCurrent(f.ctx, await f.reload())).toBe(false)
})
