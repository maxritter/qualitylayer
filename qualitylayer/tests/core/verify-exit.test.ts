// Verify's exits and the answer's authority: every way Verify cannot go on by itself ends the same
// way (the task stays at Verify, one question goes to the person), the three answers act through
// the authorities that exist, and no answer turns a failing point into a pass.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { BUILD_ALREADY_ASKED, BUILD_ASKED, questionCmd } from "../../src/cli/commands/question.ts"
import { writeConfig } from "../../src/core/config.ts"
import { amendPlan } from "../../src/core/gate/amend.ts"
import { markResolved, recordNeed } from "../../src/core/need/need.ts"
import { missingOf } from "../../src/core/next/refusal.ts"
import { verifyBrief } from "../../src/core/next/verify.ts"
import {
  EXIT_AMEND,
  EXIT_ROUND,
  EXIT_STOP,
  type ExitReason,
  exitQuestionNow,
  readVerifyExit,
} from "../../src/core/next/verify-exit.ts"
import { taskAbandon, verifyVerbCmd } from "../../src/core/next.ts"
import { refreshPages } from "../../src/core/pages/refresh.ts"
import { quotedBlock } from "../../src/core/quoted.ts"
import { answerQuestion, askQuestion, openQuestion } from "../../src/core/task/question.ts"
import { appendEvent, readEvents } from "../../src/core/task/store.ts"
import { readVerifyMode } from "../../src/core/task/verify-mode.ts"
import { verificationCurrent } from "../../src/core/verification.ts"
import { cardsPath } from "../helpers/cardFiles.ts"
import { FIXTURE_CARDS } from "../helpers/fixtures.ts"
import { legacyVerifyExit } from "../helpers/legacyVerifyExit.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

type Fixture = Awaited<ReturnType<typeof verifyFixture>>
type Reply = Awaited<ReturnType<typeof verifyVerbCmd>>

const data = (reply: Reply) => {
  if (!reply.ok) throw new Error(reply.error.message)
  return reply.data
}

/** Verify's reply as it stands (`brief verify`'s payload): the exit's question or what its answer calls for. */
const verifyNow = async (f: Fixture): Promise<Reply> => verifyBrief(f.ctx, await f.reload())

/** The moves a refusal names. */
const moves = (reply: Reply) => (reply.ok ? [] : missingOf(reply.error).map((m) => m.move))

/** One judgement that fails, and the build session's fix after it. */
async function failAndFix(f: Fixture): Promise<Reply> {
  const failed = await f.judge(false)
  await verifyVerbCmd(f.ctx, "fix")
  f.commitCode()
  return failed
}

/** Two fix rounds spent and a third failed judgement: Verify ends at its question. */
async function atTheCap(f: Fixture): Promise<Reply> {
  await failAndFix(f)
  await failAndFix(f)
  await f.judge(false)
  return legacyVerifyExit(f)
}

/** The agent asks the question the exit hands it, and the person answers with `choice`. */
async function answered(f: Fixture, reply: Reply, choice: string, words?: string) {
  const question = data(reply).question as Record<string, unknown>
  const task = await f.reload()
  // The fixture's Plan was approved without the event a real approval leaves: an answer given
  // after it is not one of the Plan's own.
  await appendEvent(f.ctx, task, { event: "gate_approved", from: "plan" })
  await f.clock.sleep(1000)
  const asked = await askQuestion(f.ctx, task, { ...question, recommended: 1 })
  if (!asked.ok) throw new Error(asked.error.message)
  const done = await answerQuestion(f.ctx, task, words ?? choice, { via: "app" })
  if (!done.ok) throw new Error(done.error.message)
}

/** The person's review stays closed and nothing was disclosed; a failed last judgement is still not current. */
const notYours = async (f: Fixture, failed = true) => {
  const task = await f.reload()
  expect(await readVerifyMode(f.ctx, task)).not.toBe("yours")
  if (failed) expect(await verificationCurrent(f.ctx, task)).toBe(false)
}

describe("the fix rounds", () => {
  test("the first judgement is no round: two failed judgements still leave a fix round", async () => {
    const f = await verifyFixture()
    const first = data(await f.judge(false))
    expect(first.mode).toBe("fixing")
    await verifyVerbCmd(f.ctx, "fix")
    f.commitCode()
    const second = data(await f.judge(false))
    expect(second.mode).toBe("fixing")
    expect(await f.rounds()).toMatchObject({ judgeRuns: 2, done: 1 })
  })

  test("a registered historical cap question still waits for its owner", async () => {
    const f = await verifyFixture()
    const exit = data(await atTheCap(f))
    expect(exit.phase).toBe("verify")
    expect(exit.exit).toMatchObject({ reason: "fix_cap", rounds: { done: 2 } })
    expect((exit.question as { id: string }).id).toBe("verify-exit-3-1")
    expect((exit.question as { choices: { label: string }[] }).choices.map((c) => c.label)).toEqual(
      [EXIT_AMEND, EXIT_ROUND, EXIT_STOP],
    )
    expect(exit.then_do).toContain("question ask")
    expect(String(exit.agents_document)).toContain("agents/03-verify.md")
    expect((await f.reload()).stage).toBe("verify")
    const registered = await askQuestion(f.ctx, await f.reload(), exit.question)
    expect(registered).toMatchObject({
      ok: true,
      data: { answered: null, question: { id: "verify-exit-3-1" } },
    })
    expect(await readVerifyMode(f.ctx, await f.reload())).toBe("asked")
    expect((await readVerifyExit(f.ctx, await f.reload()))?.reason).toBe("fix_cap")
    await notYours(f)
  })

  test("another judgement cannot start while the exit waits, however it is asked for", async () => {
    const f = await verifyFixture()
    const exit = data(await atTheCap(f))
    await askQuestion(f.ctx, await f.reload(), exit.question)
    await f.recordChecks()
    const again = data(await verifyNow(f))
    expect(again.phase).toBe("verify")
    expect(again.assignment).toBeUndefined()
    expect(again.exit).toMatchObject({ reason: "fix_cap" })
    await f.recordChecks()
    const judged = await verifyVerbCmd(f.ctx, "judge")
    expect(judged.ok).toBe(false)
    expect(moves(judged)).toEqual(["qualitylayer next"])
    expect(
      (await readEvents(f.ctx, await f.reload())).filter((e) => e.event === "verify_exit"),
    ).toHaveLength(1)
  })

  test("the rounds are re-read from the record: a crash between the event and the counter loses none", async () => {
    const f = await verifyFixture()
    const assigned = data(await f.judge(false, false))
    expect(assigned.phase).toBe("verify")
    // The round's event was written, then the process died before the iteration counter moved.
    await appendEvent(f.ctx, await f.reload(), {
      event: "verify_result",
      passed: false,
      budgeted: true,
      iteration: 1,
    })
    const read = data(await verifyVerbCmd(f.ctx, "judge"))
    expect(read.mode).toBe("fixing")
    const events = await readEvents(f.ctx, await f.reload())
    expect(events.filter((e) => e.event === "verify_result")).toHaveLength(1)
    expect(await f.rounds()).toMatchObject({ judgeRuns: 1, done: 0 })
  })
})

describe("every exit ends the same way", () => {
  async function exitsAs(f: Fixture, reply: Reply, reason: ExitReason, failed = true) {
    const exit = data(reply)
    expect(exit.phase).toBe("verify")
    expect(exit.exit).toMatchObject({ reason })
    expect(exit.question).toMatchObject({ id: expect.stringMatching(/^verify-exit-/) })
    expect((exit.question as { recommended: number }).recommended).toBeNumber()
    expect((await f.reload()).stage).toBe("verify")
    expect((await readVerifyExit(f.ctx, await f.reload()))?.reason).toBe(reason)
    await notYours(f, failed)
  }

  test("a former cap with no registered question lifts without inventing an answer", async () => {
    const f = await verifyFixture()
    await atTheCap(f)
    expect(await readVerifyMode(f.ctx, await f.reload())).toBe("fixing")
    expect(data(await verifyVerbCmd(f.ctx, "fix")).mode).toBe("fixing")
    expect(await readVerifyExit(f.ctx, await f.reload())).toBeNull()
    expect((await f.rounds()).asked).toBe(0)
    await notYours(f)
  })

  test("environment failure", async () => {
    const f = await verifyFixture()
    const assigned = data(await f.judge(true, false))
    const path = String(assigned.record_in)
    await f.ctx.fs.writeFile(
      path,
      (await f.ctx.fs.readFile(path))
        .replace(
          /- \[PASS\] done 1: [^\n]+/,
          "- [FAIL] done 1: environment: staging is down — `evidence/it1-runtime.txt`",
        )
        .replace("**Result:** pass", "**Result:** fail"),
    )
    await exitsAs(f, await verifyVerbCmd(f.ctx, "judge"), "environment")
    // The environment spent no fix round.
    expect((await f.rounds()).judgeRuns).toBe(0)
  })

  // A real Codex run of the release gate (11 November 2026) ended six sessions stuck here. Its
  // task events: verify_result passed:false, verify_exit reason "environment", the person's "One
  // more fix round" (fix_round_asked), then the same reply three times (next_circling). The fix
  // round had nothing to fix: the failures were another writer's untracked test. With the project
  // checks green on the task's source, the recheck hands out the round's judge itself.
  test("after an environment exit and the fix round asked for, the recheck hands out the next judge once the checks are green", async () => {
    const f = await verifyFixture()
    const assigned = data(await f.judge(true, false))
    const path = String(assigned.record_in)
    await f.ctx.fs.writeFile(
      path,
      (await f.ctx.fs.readFile(path))
        .replace(
          /- \[PASS\] done 1: [^\n]+/,
          "- [FAIL] done 1: environment: an unrelated untracked test fails — `evidence/it1-runtime.txt`",
        )
        .replace("**Result:** pass", "**Result:** fail"),
    )
    // The other writer's failing test is in the checkout: the project check is red there.
    await f.recordChecks(1, "1 fail: tests/zz-other-broken.test.ts\n")
    const exit = await verifyVerbCmd(f.ctx, "judge")
    expect((data(exit).exit as { reason?: string }).reason).toBe("environment")
    await answered(f, exit, EXIT_ROUND)
    expect(data(await verifyNow(f)).then_do).toBe("qualitylayer verify fix")
    expect(data(await verifyVerbCmd(f.ctx, "fix")).mode).toBe("fixing")
    // Nothing of the task's to fix: the task stays in Verify and the record shows the round asked.
    expect((await f.reload()).stage).toBe("verify")
    const events = (await readEvents(f.ctx, await f.reload())).map((e) => e.event)
    const kept = events.map(String).filter((e) => /^verify_|fix_round|tasks_complete/.test(e))
    expect(kept.slice(-3)).toEqual(["verify_result", "verify_exit", "fix_round_asked"])
    // The project checks pass on the task's source (the clean copy's run is the record).
    await f.recordChecks()
    const again = data(await verifyVerbCmd(f.ctx, "recheck"))
    expect(again.phase).toBe("verify")
    expect(again.assignment).toBeString()
    expect(again.iteration).toBe(2)
    expect((again.helper as { role?: string } | undefined)?.role).toBe("judge")
    expect(again.then_do).toBe("qualitylayer verify judge")
    // Asked once more while that judge has not reported: no circling, the judge is named again.
    const once = data(await verifyVerbCmd(f.ctx, "judge"))
    expect(once.circling).toBeUndefined()
  })

  test("check budget: only checks fail and one ran out of its time", async () => {
    const f = await verifyFixture()
    const assigned = data(await f.judge(true, false))
    const path = String(assigned.record_in)
    await f.ctx.fs.writeFile(
      path,
      (await f.ctx.fs.readFile(path))
        .replace("[PASS] check: `bun test` — all green", "[FAIL] check: `bun test` — timed out")
        .replace("**Result:** pass", "**Result:** fail"),
    )
    const task = await f.reload()
    const recorded = join(task.runtimeDir, "checks.json")
    const rows = JSON.parse(await f.ctx.fs.readFile(recorded))
    rows[rows.length - 1].timedOut = true
    await f.ctx.fs.writeFile(recorded, JSON.stringify(rows))
    await exitsAs(f, await verifyVerbCmd(f.ctx, "judge"), "check_budget")
  })

  test("a person is needed: every point passes while something only they can do is open", async () => {
    const f = await verifyFixture()
    const task = await f.reload()
    const cards = cardsPath(task.dir)
    await f.ctx.fs.writeFile(
      cards,
      (await f.ctx.fs.readFile(cards)).replace(/- \[x\] T2\b/, "- [ ] T2"),
    )
    const need = await recordNeed(f.ctx, task, {
      for: "T2",
      kind: "account",
      words: "A private test account. Only its owner can create it.",
    })
    expect(need.ok).toBe(true)
    await exitsAs(f, await f.judge(true), "person_needed", false)
  })

  test("a person is needed, then the need is done: the passed round opens the person's review without another judge", async () => {
    const f = await verifyFixture()
    const task = await f.reload()
    const cards = cardsPath(task.dir)
    await f.ctx.fs.writeFile(
      cards,
      (await f.ctx.fs.readFile(cards)).replace(/- \[x\] T2\b/, "- [ ] T2"),
    )
    await recordNeed(f.ctx, task, {
      for: "T2",
      kind: "account",
      words: "A private test account. Only its owner can create it.",
    })
    await exitsAs(f, await f.judge(true), "person_needed", false)
    // Still open: the same exit answers, and it says how a need that is met already is closed.
    const still = data(await verifyNow(f))
    expect(still.exit).toMatchObject({ reason: "person_needed" })
    expect(String(still.instructions)).toContain("qualitylayer need resolved T<n>")
    expect((await markResolved(f.ctx, task, "T2")).ok).toBe(true)
    await f.ctx.fs.writeFile(
      cards,
      (await f.ctx.fs.readFile(cards)).replace("- [ ] T2", "- [x] T2"),
    )
    const opened = data(await verifyNow(f))
    expect(opened.phase).toBe("final")
    expect((await f.reload()).stage).toBe("verify")
    expect(await readVerifyMode(f.ctx, await f.reload())).toBe("yours")
    expect((await f.reload()).iterations).toBe(1)
    expect(await readVerifyExit(f.ctx, await f.reload())).toBeNull()
  })

  test("independent review off: an open need still ends Verify at its question", async () => {
    const f = await verifyFixture()
    await writeConfig(f.ctx, { independentReview: { enabled: false } })
    const task = await f.reload()
    const need = await recordNeed(f.ctx, task, {
      for: "T2",
      kind: "account",
      words: "A private test account. Only its owner can create it.",
    })
    expect(need.ok).toBe(true)
    await exitsAs(f, await verifyNow(f), "person_needed", false)
  })

  test("exhausted release wait", async () => {
    const release = `### Slice 3: Deploy staging

**Release:** yes

- [ ] T4 Deploy staging

**Validation:** automated: \`check-staging-version\`

`
    const card = `#### T4
- **Objective:** Deploy the build to staging.
- **Done when:**
  - staging reports this commit
  - verify: \`check-staging-version\`

`
    const cards = FIXTURE_CARDS.replace("#### T1", `${release}#### T1`).replace(
      "## Proof order",
      `${card}## Proof order`,
    )
    const f = await verifyFixture(cards)
    const need = await recordNeed(f.ctx, await f.reload(), {
      for: "T4",
      kind: "permission",
      words: "Allow a deploy to staging. Its live validation cannot run before it is deployed.",
    })
    expect(need.ok).toBe(true)
    await f.recordChecks()
    await exitsAs(f, await verifyVerbCmd(f.ctx, "judge"), "release_wait", false)
  })

  test("the exit lists what is open, and the same cause is recorded once", async () => {
    const f = await verifyFixture()
    const exit = data(await atTheCap(f))
    expect((exit.exit as { open: { text: string }[] }).open).toContainEqual(
      expect.objectContaining({ text: expect.stringContaining("the flag prints nothing") }),
    )
    await verifyNow(f)
    await verifyNow(f)
    const events = await readEvents(f.ctx, await f.reload())
    expect(events.filter((e) => e.event === "verify_exit")).toHaveLength(1)
  })
})

describe("the answer's authority", () => {
  test("another fix round: refused before the person answers", async () => {
    const f = await verifyFixture()
    const exit = data(await atTheCap(f))
    await askQuestion(f.ctx, await f.reload(), exit.question)
    const refused = await verifyVerbCmd(f.ctx, "fix")
    expect(refused.ok).toBe(false)
    expect((await f.rounds()).asked).toBe(0)
    expect((await f.reload()).stage).toBe("verify")
  })

  test("another fix round: refused when the person chose something else", async () => {
    const f = await verifyFixture()
    const exit = await atTheCap(f)
    await answered(f, exit, EXIT_STOP)
    const refused = await verifyVerbCmd(f.ctx, "fix")
    expect(refused.ok).toBe(false)
    expect((await f.rounds()).asked).toBe(0)
  })

  test("another fix round: refused when nothing was asked, nothing waits or a fix has nothing to fix", async () => {
    const f = await verifyFixture()
    expect((await verifyVerbCmd(f.ctx, "fix")).ok).toBe(false)
  })

  test("another fix round: recorded as asked by the person, raises the cap by one, starts the fix round", async () => {
    const f = await verifyFixture()
    const exit = await atTheCap(f)
    await answered(f, exit, EXIT_ROUND)
    // The reply while the answer is read names the command that acts on it.
    const told = data(await verifyNow(f))
    expect(told.then_do).toBe("qualitylayer verify fix")
    expect(told.answer).toMatchObject({ choice: EXIT_ROUND })
    const round = data(await verifyVerbCmd(f.ctx, "fix"))
    expect(round.mode).toBe("fixing")
    expect(round.gaps).toEqual([
      expect.objectContaining({ subject: "dod T2", text: quotedBlock("the flag prints nothing") }),
    ])
    const task = await f.reload()
    expect(task.stage).toBe("verify")
    expect(await readVerifyMode(f.ctx, task)).toBe("fixing")
    const asked = (await readEvents(f.ctx, task)).filter((e) => e.event === "fix_round_asked")
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ by: "user", answer: { choice: EXIT_ROUND, via: "app" } })
    expect(await f.rounds()).toMatchObject({ asked: 1, done: 2 })
    expect(await readVerifyExit(f.ctx, task)).toBeNull()
    // The same answer cannot be taken twice.
    await verifyVerbCmd(f.ctx, "fix")
    expect((await f.rounds()).asked).toBe(1)
  })

  test("the old approved round is recorded once and another failure does not open a new cap", async () => {
    const f = await verifyFixture()
    const first = await atTheCap(f)
    await answered(f, first, EXIT_ROUND)
    await verifyVerbCmd(f.ctx, "fix")
    f.commitCode()
    const again = data(await f.judge(false))
    expect(again.mode).toBe("fixing")
    expect(again.exit).toBeUndefined()
    const events = await readEvents(f.ctx, await f.reload())
    expect(events.filter((e) => e.event === "verify_exit")).toHaveLength(1)
    await notYours(f)
  })

  test("the person's amendment of Done means resets the count; the exit ends and the checks run again", async () => {
    const f = await verifyFixture()
    const exit = await atTheCap(f)
    await answered(f, exit, EXIT_AMEND, "Print the commit too, support needs it")
    const path = join(f.task.dir, "01-plan.md")
    await f.ctx.fs.writeFile(
      path,
      (await f.ctx.fs.readFile(path)).replace(
        "prints the semantic version from package.json and exits 0.",
        "prints the semantic version and the commit, and exits 0.",
      ),
    )
    const amended = await amendPlan(f.ctx, await f.reload(), {
      by: "user",
      note: 'user: "print the commit too, support needs it"',
    })
    if (!amended.ok) throw new Error(amended.error.message)
    expect(await f.rounds()).toMatchObject({ judgeRuns: 0, done: 0, asked: 0 })
    f.commitCode()
    await f.recordChecks()
    const again = data(await verifyVerbCmd(f.ctx, "judge"))
    expect(again.exit).toBeUndefined()
    expect(again.assignment).toBeString()
    expect(await readVerifyExit(f.ctx, await f.reload())).toBeNull()
    expect((await f.reload()).stage).toBe("verify")
  })

  test("the agent's own amendment neither resets the count nor ends the exit", async () => {
    const f = await verifyFixture()
    const exit = data(await atTheCap(f))
    await askQuestion(f.ctx, await f.reload(), exit.question)
    const path = cardsPath(f.task.dir)
    await f.ctx.fs.writeFile(
      path,
      (await f.ctx.fs.readFile(path)).replace("Add one usage line.", "Add one usage line for it."),
    )
    const amended = await amendPlan(f.ctx, await f.reload(), { by: "agent", note: "usage wording" })
    expect(amended.ok).toBe(true)
    expect(await f.rounds()).toMatchObject({ judgeRuns: 3 })
    const reply = data(await verifyNow(f))
    expect(reply.exit).toMatchObject({ reason: "fix_cap" })
    expect(reply.assignment).toBeUndefined()
    // The judge verb waits for the person's answer instead of handing out a judge.
    expect(moves(await verifyVerbCmd(f.ctx, "judge"))).toEqual(["qualitylayer next"])
  })

  test("stopping the task ends it; nothing passes", async () => {
    const f = await verifyFixture()
    const exit = await atTheCap(f)
    await answered(f, exit, EXIT_STOP)
    const told = data(await verifyNow(f))
    expect(told.then_do).toBe("qualitylayer task abandon")
    const stopped = data(await taskAbandon(f.ctx))
    expect(stopped.done).toBe(true)
    const task = await f.reload()
    expect(task.stage).toBe("abandoned")
    expect(await verificationCurrent(f.ctx, task)).toBe(false)
  })

  test("no answer turns failed evidence into a pass: the person's review stays closed, whatever was answered", async () => {
    for (const choice of [EXIT_AMEND, EXIT_ROUND, EXIT_STOP]) {
      const f = await verifyFixture()
      const exit = await atTheCap(f)
      await answered(f, exit, choice)
      await verifyNow(f)
      const task = await f.reload()
      expect(task.stage).toBe("verify")
      expect(await readVerifyMode(f.ctx, task)).not.toBe("yours")
      expect(await verificationCurrent(f.ctx, task)).toBe(false)
      const events = await readEvents(f.ctx, task)
      expect(events.filter((e) => e.event === "verify_result" && e.passed === true)).toEqual([])
    }
  })

  test("the person's review opens once every point passes, as approved", async () => {
    const f = await verifyFixture()
    await failAndFix(f)
    const passed = data(await f.judge(true))
    expect(passed.phase).toBe("final")
    expect((await f.reload()).stage).toBe("verify")
    expect(await readVerifyMode(f.ctx, await f.reload())).toBe("yours")
    expect((await f.rounds()).judgeRuns).toBe(0)
  })
})

/** No App is started and no browser opened from a test that sends a question. */
const QUIET = { env: { QUALITYLAYER_NO_COCKPIT: "1", QUALITYLAYER_NO_BROWSER: "1" } }

describe("the exit question once it is with the person", () => {
  type Asked = {
    status?: string
    id?: string
    number?: number
    then_do?: string
    already?: boolean
  }

  test("Verify says it is asked and since when, and never hands out `question ask` again", async () => {
    const f = await verifyFixture(undefined, QUIET)
    const exit = data(await atTheCap(f))
    const question = exit.question as { id: string }
    expect(exit.then_do).toContain("question ask")
    // The exit names its own moves rather than a section no phase text has.
    expect(String(exit.instructions)).not.toContain("When it does not pass")
    expect(String(exit.instructions)).toContain("this reply's `question` once")
    const asked = await questionCmd(f.ctx, ["ask", JSON.stringify(question)])
    expect(asked.ok, JSON.stringify(asked)).toBe(true)
    const open = await openQuestion(f.ctx, await f.reload())
    if (!open) throw new Error("The exit question is not open")
    for (const _ of [1, 2]) {
      const again = data(await verifyNow(f))
      expect(again.phase).toBe("verify")
      expect(again.exit).toMatchObject({ reason: "fix_cap" })
      // Nothing to ask again: no question to send and no command that sends one.
      expect(again.question).toBeUndefined()
      expect(String(again.then_do ?? "")).not.toContain("question ask")
      expect(String(again.instructions)).not.toContain("question ask")
      expect(again.asked).toMatchObject({
        id: question.id,
        number: open.number,
        since: new Date(open.asked).toISOString(),
      })
      expect(String(again.instructions)).toContain("is with the person since")
      // A move the agent can take on its own, and the one way to wait.
      expect(String(again.instructions)).toContain("does not depend on the answer")
      expect(again.then_do).toBe("qualitylayer question poll --wait --json")
    }
    // The judge verb names the same wait.
    expect(moves(await verifyVerbCmd(f.ctx, "judge"))).toEqual(["qualitylayer next"])
  })

  test("asking the same exit question again is the already-open reply, not a second card", async () => {
    const f = await verifyFixture(undefined, QUIET)
    const exit = data(await atTheCap(f))
    const raw = JSON.stringify(exit.question)
    const first = await questionCmd(f.ctx, ["ask", raw])
    if (!first.ok) throw new Error(first.error.message)
    const one = first.data as Asked
    expect(one.status).toBe("asked")
    expect(one.then_do).toBe(BUILD_ASKED)
    const opened = await openQuestion(f.ctx, await f.reload())
    const second = await questionCmd(f.ctx, ["ask", raw])
    if (!second.ok) throw new Error(second.error.message)
    const two = second.data as Asked
    expect(two.status).toBe("asked")
    expect(two.already).toBe(true)
    expect(two.id).toBe(one.id)
    expect(two.number).toBe(one.number)
    expect(two.then_do).toBe(BUILD_ALREADY_ASKED)
    expect(two.then_do).not.toBe(one.then_do)
    // One card: the same question, asked once.
    expect(await openQuestion(f.ctx, await f.reload())).toEqual(opened)
    expect(
      (await readEvents(f.ctx, await f.reload())).filter((e) => e.event === "question_asked"),
    ).toHaveLength(1)
  })
})

describe("what the exit question recommends", () => {
  type Recommended = { id: string; recommended: number; why: string; choices: { label: string }[] }

  test("with nothing fixed since the last judgement it stays as it was", async () => {
    const f = await verifyFixture()
    const question = data(await atTheCap(f)).question as Recommended
    expect(question.choices[question.recommended]?.label).toBe(EXIT_AMEND)
    expect(question.why).toMatch(/^\d+ points? (is|are) open after 2 fix rounds\.$/)
  })

  test("a fix registered after the last judgement, which no judge has read, makes one more fix round the recommendation", async () => {
    const f = await verifyFixture(undefined, QUIET)
    const former = data(await atTheCap(f))
    // The build session commits its fix after the judgement that ended the rounds.
    f.commitCode()
    const exit = await readVerifyExit(f.ctx, await f.reload())
    if (!exit) throw new Error("Missing historical exit")
    const question = (await exitQuestionNow(f.ctx, await f.reload(), exit)) as Recommended
    expect(question.id).toBe((former.question as Recommended).id)
    expect(question.choices[question.recommended]?.label).toBe(EXIT_ROUND)
    expect(question.why).toContain("A fix registered after the last judgement has not been judged")
    expect(question.why).toMatch(
      /\d+ points? (was|were) open at that judgement, after 2 fix rounds/,
    )
    // Sent as it is, it is stored and shown as recommended.
    const asked = await questionCmd(f.ctx, ["ask", JSON.stringify({ id: question.id })])
    expect(asked.ok, JSON.stringify(asked)).toBe(true)
    const open = await openQuestion(f.ctx, await f.reload())
    expect(open?.recommended).toBe(question.recommended)
    expect(open?.why).toBe(question.why)
    expect(data(await verifyNow(f)).asked).toMatchObject({
      recommended: EXIT_ROUND,
      why: question.why,
    })
  })

  test("the agent's own recommendation and its line of evidence are stored and shown", async () => {
    const f = await verifyFixture(undefined, QUIET)
    const question = data(await atTheCap(f)).question as Recommended
    const stop = question.choices.findIndex((c) => c.label === EXIT_STOP)
    const why = "The approach cannot meet point 2: the API has no such field."
    const asked = await questionCmd(f.ctx, [
      "ask",
      JSON.stringify({ ...question, recommended: stop, why }),
    ])
    expect(asked.ok, JSON.stringify(asked)).toBe(true)
    const open = await openQuestion(f.ctx, await f.reload())
    expect(open?.recommended).toBe(stop)
    expect(open?.why).toBe(why)
    expect(data(await verifyNow(f)).asked).toMatchObject({ recommended: EXIT_STOP, why })
    const shown = await questionCmd(f.ctx, ["show", question.id])
    if (!shown.ok) throw new Error(shown.error.message)
    expect(shown.data).toMatchObject({
      status: "open",
      id: question.id,
      recommended: stop,
      recommended_choice: EXIT_STOP,
      why,
    })
  })
})

describe("the Verify files", () => {
  test("Fix rounds are written in the agents' file; the step file has no Open items", async () => {
    const f = await verifyFixture(undefined, { quality: "none" })
    const verify = join(f.task.dir, "03-verify.md")
    await f.ctx.fs.remove(verify)
    await verifyNow(f)
    await f.judge(false)
    await refreshPages(f.ctx, await f.reload())
    const people = await f.ctx.fs.readFile(verify)
    const agents = await f.ctx.fs.readFile(join(f.task.dir, "agents/03-verify.md"))
    expect(agents).toContain("## Fix rounds")
    expect(agents).toContain("- Round 1 · 1 finding still open")
    expect(people).not.toContain("## Fix rounds")
    expect(people).not.toContain("ql:fix-rounds")
    expect(people).not.toContain("## Open items")
    expect(people).not.toContain("ql:open-items")
  })
})
