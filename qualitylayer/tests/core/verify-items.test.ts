// Human-only evidence in the person's review remains unconfirmed until an explicit attestation.
// One final approval controls delivery; evidence never grants publication authority.

import { describe, expect, test } from "bun:test"
import { readAttestations, recordAttestation } from "../../src/core/attestations.ts"
import { putDrafts } from "../../src/core/gate/comments.ts"
import { open, readGate, record, saveDecision, wait as waitGate } from "../../src/core/gate/gate.ts"
import { flattenItems } from "../../src/core/items.ts"
import { shipVerb, verifyVerbCmd } from "../../src/core/next.ts"
import { readShipRecord, writeShipRecord } from "../../src/core/ship/choice.ts"
import { taskItems } from "../../src/core/task/items.ts"
import { askQuestion, openQuestion } from "../../src/core/task/question.ts"
import { readEvents } from "../../src/core/task/store.ts"
import { readVerifyMode } from "../../src/core/task/verify-mode.ts"
import { verifyFixture, writeAgentVerify as writeAgentReview } from "../helpers/verifyFixture.ts"

/** The Plan's Done means with a second point only the person can confirm. */
const ONLY_YOU_DONE_MEANS = `Runs as: a script on the built binary

### 1. The binary prints its version.

\`app --version\` prints the semantic version from package.json and exits 0.

| Step | Action | Expected |
|---|---|---|
| A1 | Run the built binary with \`--version\` | it prints exactly the version in package.json and exits 0 |

### 2. A live call gives 7 days.

The trial service answers one live call.

| Step | Action | Expected |
|---|---|---|
| A2 | Make one live call to the trial service | it answers with 7 days |`

type Fixture = Awaited<ReturnType<typeof verifyFixture>>

/** A passed round whose Done means has a point only the person can confirm, judged `[USER]`. */
async function reviewing(): Promise<Fixture> {
  const f = await verifyFixture(undefined, { doneMeans: ONLY_YOU_DONE_MEANS })
  const assigned = await f.judge(true, false)
  if (!assigned.ok) throw new Error("no assignment")
  const path = String(assigned.data.record_in)
  const written = await f.ctx.fs.readFile(path)
  await f.ctx.fs.writeFile(
    path,
    written.replace(
      "- [PASS] done 1:",
      "- [USER] done 2: one live call to the trial service; the agent made it while planning but kept no output\n- [PASS] done 1:",
    ),
  )
  const reply = await verifyVerbCmd(f.ctx, "judge")
  expect(reply.ok && reply.data.phase).toBe("final")
  return f
}

describe("Human-only Review evidence and final authority", () => {
  test("plain final approval records no publishing while an explicit pull request choice is retained", async () => {
    for (const explicit of [false, true]) {
      const f = await verifyFixture()
      await f.judge(true, false)
      const ready = await verifyVerbCmd(f.ctx, "judge")
      expect(ready.ok && ready.data.phase).toBe("final")
      const task = await f.reload()
      await writeAgentReview(f)
      expect((await open(f.ctx, task, "final")).ok).toBe(true)
      if (explicit) await writeShipRecord(f.ctx, task, { choice: "pull-request", state: "opening" })
      const gate = await readGate(f.ctx, task)
      const decided = await record(f.ctx, task, "approved", {
        by: "cockpit",
        gateId: gate?.id,
        revision: gate?.revision,
      })
      expect(decided.ok).toBe(true)
      expect((await readShipRecord(f.ctx, task))?.choice).toBe(explicit ? "pull-request" : "only")
    }
  })

  test("a question or an Approve with an id no Review had is refused; the open Review's Approve saves", async () => {
    const f = await reviewing()
    const task = await f.reload()
    await writeAgentReview(f)
    const opened = await open(f.ctx, task, "final")
    if (!opened.ok) throw new Error(opened.error.message)
    const approval = opened.data.chat_review.find((q) => q.item === undefined)
    if (!approval) throw new Error("missing actual approval question")
    const before = await readGate(f.ctx, task)
    await recordAttestation(f.ctx, task, { item: "done 2", text: "I made the call", by: "you" })
    const refused = await askQuestion(f.ctx, task, { ...approval, gateId: "older-final-gate" })
    expect(refused.ok).toBe(false)
    expect(await openQuestion(f.ctx, task)).toBeNull()
    expect(await readGate(f.ctx, task)).toEqual(before)
    const wrong = await askQuestion(f.ctx, task, {
      ...approval,
      gate: "01-plan.md",
      gateId: opened.data.gateId,
    })
    expect(wrong.ok).toBe(false)
    const { gateId: _gateId, ...shorthand } = approval
    const current = await askQuestion(f.ctx, task, shorthand)
    expect(current.ok && current.data.question.gateId).toBe(opened.data.gateId)
    // An id no Review of this task ever had names nothing the person saw: it is refused. Every id the
    // task did show still approves (tests/server/review-final-approval.test.ts); the open one saves here.
    const unknown = await record(f.ctx, task, "approved", {
      by: "cockpit",
      gateId: "older-final-gate",
    })
    expect(unknown.ok).toBe(false)
    const shown = await record(f.ctx, task, "approved", {
      by: "cockpit",
      gateId: opened.data.gateId,
    })
    expect(shown.ok).toBe(true)
    expect((await readGate(f.ctx, task))?.decision).toBe("approved")
  })

  test("wait delivers final approval once without applying it; ship then ships the approved task", async () => {
    const f = await reviewing()
    const task = await f.reload()
    await recordAttestation(f.ctx, task, { item: "done 2", text: "I made the call", by: "you" })
    await writeAgentReview(f)
    expect((await open(f.ctx, task, "final")).ok).toBe(true)
    const gate = await readGate(f.ctx, task)
    // The approval saved and not yet applied (the App was cut off): `record` applies at once.
    expect(
      (
        await saveDecision(f.ctx, task, "approved", {
          by: "cockpit",
          gateId: gate?.id,
          revision: gate?.revision,
        })
      ).ok,
    ).toBe(true)
    const before = await readEvents(f.ctx, task)
    expect((await f.reload()).stage).toBe("verify")
    expect(await readVerifyMode(f.ctx, await f.reload())).toBe("yours")
    expect((await readGate(f.ctx, task))?.settled).not.toBe(true)
    expect(await readEvents(f.ctx, task)).toEqual(before)
    expect((await shipVerb(f.ctx)).ok).toBe(true)
    expect((await f.reload()).stage).toBe("shipped")
    expect((await readGate(f.ctx, task))?.settled).toBe(true)
    expect((await readEvents(f.ctx, task)).filter((e) => e.event === "task_shipped")).toHaveLength(
      1,
    )
  })

  test("a [USER] point remains optional unconfirmed evidence with explicit attestation actions", async () => {
    const f = await reviewing()
    const task = await f.reload()
    const items = flattenItems(await taskItems(f.ctx, task, null)).filter(
      (i) => i.step === "verify",
    )
    const confirm = items.find((i) => i.kind === "confirm")
    expect(confirm).toMatchObject({
      id: "verify:confirm:done:2",
      family: "confirm",
      kindLabel: "Only you can confirm",
      what: "A live call gives 7 days",
      blocking: false,
      uncounted: true,
      state: "open",
      answers: { options: ["confirm", "record"] },
    })
    expect(confirm?.why).toContain("kept no output")
    expect(confirm?.answer).toBeUndefined()
    expect(await readAttestations(f.ctx, task)).toEqual([])
  })

  test("an attestation settles it, with who confirmed", async () => {
    const f = await reviewing()
    const task = await f.reload()
    const words = "Max made $(date) and `id` at $HOME's desk"
    await recordAttestation(f.ctx, task, { item: "done 2", text: words, by: "you" })
    const confirm = flattenItems(await taskItems(f.ctx, task, null)).find(
      (i) => i.kind === "confirm",
    )
    expect(confirm).toMatchObject({
      state: "settled",
      answer: { kind: "confirm", by: "you", note: words },
    })
    expect(await readAttestations(f.ctx, task)).toMatchObject([
      { item: "done:2", by: "you", text: words },
    ])
  })

  /** The final review opened, one diff comment sent with changes, then the agent's wait hears it. */
  async function sent(draft: Parameters<typeof putDrafts>[3][number]) {
    const f = await reviewing()
    const task = await f.reload()
    await writeAgentReview(f)
    const opened = await open(f.ctx, task, "final")
    if (!opened.ok) throw new Error(opened.error.message)
    await putDrafts(f.ctx, task, "final", [draft])
    await saveDecision(f.ctx, task, "changes", { by: "cockpit" })
    const handed = await waitGate(f.ctx, task)
    if (!handed.ok) throw new Error(handed.error.message)
    return { f, reply: handed.data as { comments?: unknown[]; then_do?: string } }
  }

  // The person's comment no longer sends the build to Implement as a gap (plan §3.1, §3.2): it
  // reopens their review (`rechecking`) and reaches the agent with its file and line.
  test("a comment on a line of the diff reaches the agent as a delivered comment with its file and line", async () => {
    const { f, reply } = await sent({
      remark: "Which one wins?",
      anchor: { file: "src/main.ts", side: "new", line: 12 },
    })
    expect(reply.comments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          remark: "Which one wins?",
          delivered: true,
          anchor: { file: "src/main.ts", side: "new", line: 12 },
        }),
      ]),
    )
    expect(typeof reply.then_do).toBe("string")
    expect(["rechecking", "yours"]).toContain(String(await readVerifyMode(f.ctx, await f.reload())))
  })
})
