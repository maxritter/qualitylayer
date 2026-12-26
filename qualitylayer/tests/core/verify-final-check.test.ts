// A fix round's re-judgement does not wait for the project checks; the person's review opens only once the
// project checks have passed on the final source, and a red result routes back to a fix or the exit
// question.

import { describe, expect, test } from "bun:test"
import { type CommandRunner, readCheckRecords, runCheck } from "../../src/core/checks.ts"
import { writeConfig } from "../../src/core/config.ts"
import { verifyBrief } from "../../src/core/next/verify.ts"
import { verifyVerbCmd } from "../../src/core/next.ts"
import { readEvents } from "../../src/core/task/store.ts"
import { readVerifyMode } from "../../src/core/task/verify-mode.ts"
import { proveSteps, verifyFixture } from "../helpers/verifyFixture.ts"

type Fixture = Awaited<ReturnType<typeof verifyFixture>>

/** Verify's reply as it stands (`brief verify`'s payload). */
const verifyNow = async (f: Fixture) => verifyBrief(f.ctx, await f.reload())

/** Verify's mode, read from the record. */
const mode = async (f: Fixture) => readVerifyMode(f.ctx, await f.reload())

/** An ordinary Plan: one project check line, no annotations. */
async function fixture() {
  const f = await verifyFixture(undefined, { checks: false })
  const exits: Record<string, number> = {}
  const runner: CommandRunner = async (command) => ({
    exit: exits[command] ?? 0,
    ms: 1200,
    output: `ran ${command}\n`,
  })
  const checkAll = () => runCheck(f.ctx, f.task, { kind: "all" }, runner)
  /** A reviewer fail and the build session's fix. */
  const failAndFix = async () => {
    await f.judge(false, true, { recordChecks: false })
    await verifyVerbCmd(f.ctx, "fix")
    f.commitCode()
  }
  return { f, exits, runner, checkAll, failAndFix }
}

describe("a fix round", () => {
  test("is re-judged without the project checks, and the person's review waits for the project checks to pass", async () => {
    const { f, checkAll, failAndFix } = await fixture()
    await checkAll()
    await failAndFix()
    const records = (await readCheckRecords(f.ctx, f.task)).length
    // The focused checks the agent chose are its own; no project check is recorded before the judge.
    const scoped = await f.judge(true, true, { recordChecks: false })
    expect(scoped.ok && scoped.data.command).toBe("qualitylayer verify --json")
    expect((await readCheckRecords(f.ctx, f.task)).length).toBe(records)
    expect((await f.reload()).stage).toBe("verify")
    expect(await mode(f)).not.toBe("yours")
    await checkAll()
    const opened = await verifyNow(f)
    expect(opened.ok).toBe(true)
    expect(await mode(f)).toBe("yours")
  })

  test("a first judgement still starts from the recorded project checks", async () => {
    const { f } = await fixture()
    const reply = await verifyVerbCmd(f.ctx, "judge")
    expect(reply.ok && reply.data.command).toBe("qualitylayer verify --json")
  })

  test("project checks already green on the final source open the person's review at once", async () => {
    const { f, checkAll, failAndFix } = await fixture()
    await checkAll()
    await failAndFix()
    await checkAll()
    const passed = await f.judge(true, true, { recordChecks: false })
    expect(passed.ok && passed.data.command).toBeUndefined()
    expect(await mode(f)).toBe("yours")
  })
})

describe("a red final check", () => {
  /** The pass after a fix round, asking for the project checks on the final source. */
  async function atFinalCheck(fixes = 1) {
    const x = await fixture()
    await x.checkAll()
    for (let i = 0; i < fixes; i++) {
      await x.failAndFix()
      if (i < fixes - 1) await x.checkAll()
    }
    const scoped = await x.f.judge(true, true, { recordChecks: false })
    expect(scoped.ok && scoped.data.command).toBe("qualitylayer verify --json")
    return x
  }

  test("does not open the person's review: the pass is withdrawn and Verify goes to a fix round", async () => {
    const { f, exits, checkAll } = await atFinalCheck()
    exits["bun test"] = 1
    const run = await checkAll()
    expect(run.ok && run.data.passed).toBe(false)
    const after = await verifyNow(f)
    expect((await f.reload()).stage).toBe("verify")
    expect(await mode(f)).toBe("fixing")
    expect(after.ok && String(after.data.message)).toContain("`bun test` exited 1")
    await verifyNow(f)
    const events = await readEvents(f.ctx, f.task)
    expect(events.filter((e) => e.event === "verify_withdrawn")).toHaveLength(1)
  })

  test("a late failed final check allows another fix and keeps review closed", async () => {
    const { f, exits, checkAll } = await atFinalCheck(2)
    exits["bun test"] = 1
    await checkAll()
    const after = await verifyNow(f)
    expect((await f.reload()).stage).toBe("verify")
    expect(after.ok && after.data.mode).toBe("fixing")
    await verifyNow(f)
    expect((await f.reload()).stage).toBe("verify")
    expect(await mode(f)).toBe("fixing")
  })

  test("a check that timed out is no pass either", async () => {
    const { f } = await atFinalCheck()
    const timedOut: CommandRunner = async () => ({ exit: null, ms: 5, output: "", timedOut: true })
    await runCheck(f.ctx, f.task, { kind: "all" }, timedOut)
    const after = await verifyNow(f)
    expect((await f.reload()).stage).toBe("verify")
    expect(after.ok && (after.data.exit as { reason: string }).reason).toBe("check_budget")
  })

  test("a red check recorded before the re-judgement does not pass it to the person", async () => {
    const { f, exits, checkAll, failAndFix } = await fixture()
    await checkAll()
    await failAndFix()
    exits["bun test"] = 1
    await checkAll()
    await f.judge(true, true, { recordChecks: false })
    expect(await mode(f)).not.toBe("yours")
  })
})

describe("with Independent review off", () => {
  async function unreviewed() {
    const x = await fixture()
    await writeConfig(x.f.ctx, { independentReview: { enabled: false } })
    return x
  }

  test("a red project check keeps the task from the person's review and starts a fix round", async () => {
    const { f, exits, checkAll } = await unreviewed()
    exits["bun test"] = 1
    await checkAll()
    const after = await verifyNow(f)
    expect((await f.reload()).stage).toBe("verify")
    expect(await mode(f)).toBe("fixing")
    expect(after.ok && String(after.data.message)).toContain("`bun test` exited 1")
  })

  test("a green run opens the person's review once every step is proven, and never from the brief", async () => {
    const { f, checkAll } = await unreviewed()
    await checkAll()
    const brief = await verifyNow(f)
    expect(brief.ok && brief.data).toMatchObject({
      phase: "verify",
      command: "qualitylayer verify --json",
      then_do: "qualitylayer verify judge",
    })
    const open = await verifyVerbCmd(f.ctx, "judge")
    expect(open.ok && open.data).toMatchObject({ phase: "verify", unproven: ["A1", "A2"] })
    expect(await mode(f)).toBe("checking")
    await proveSteps(f)
    expect((await verifyVerbCmd(f.ctx, "judge")).ok).toBe(true)
    expect(await mode(f)).toBe("yours")
  })

  test("red checks continue to report actionable fixes", async () => {
    const { f, exits, checkAll } = await unreviewed()
    exits["bun test"] = 1
    let reply: Awaited<ReturnType<typeof verifyNow>> | undefined
    for (let i = 0; i < 3; i++) {
      await checkAll()
      reply = await verifyNow(f)
      if (i < 2) {
        expect(await mode(f)).toBe("fixing")
        await verifyVerbCmd(f.ctx, "fix")
        f.commitCode()
        expect((await f.reload()).stage).toBe("verify")
      }
    }
    expect((await f.reload()).stage).toBe("verify")
    expect(reply?.ok && reply.data.mode).toBe("fixing")
  })
})
