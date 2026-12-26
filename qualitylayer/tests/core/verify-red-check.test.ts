// A red project check is a red gate (Max, 9 November 2026): a reviewer's verdict alone never lets it
// through. It stops being the task's to fix only for a good reason the evidence shows: the same check
// is red on the task's base commit too (`check all --base` records that run) and every test that
// fails now also failed there, matched by name, or the person, at the exit question, chose to keep it
// red. Everything else stays open, a new failure named, and every reply that reports a red check names
// the moves.

import { describe, expect, test } from "bun:test"
import { asExitQuestion } from "../../src/cli/commands/question.ts"
import { type CommandRunner, readCheckRecords, runCheck } from "../../src/core/checks.ts"
import { type BaseCheckout, runBaseCheck } from "../../src/core/checks-base.ts"
import { open, record, reviewSettled } from "../../src/core/gate/gate.ts"
import { buildRevision } from "../../src/core/gate/revision.ts"
import { missingOf } from "../../src/core/next/refusal.ts"
import { verifyBrief } from "../../src/core/next/verify.ts"
import { EXIT_KEEP, readVerifyExit } from "../../src/core/next/verify-exit.ts"
import { verifyVerbCmd } from "../../src/core/next.ts"
import { openItemsOf } from "../../src/core/open-items.ts"
import { checksLaneOf } from "../../src/core/pages/records.ts"
import { newFailures, projectRedState, redProjectChecks } from "../../src/core/red-checks.ts"
import { answerQuestion, askQuestion, openQuestion } from "../../src/core/task/question.ts"
import { appendEvent, patchReadme, readEvents } from "../../src/core/task/store.ts"
import { readVerifyMode } from "../../src/core/task/verify-mode.ts"
import { ok } from "../../src/ctx.ts"
import { legacyVerifyExit } from "../helpers/legacyVerifyExit.ts"
import { verifyFixture, writeAgentVerify as writeAgentReview } from "../helpers/verifyFixture.ts"

type F = Awaited<ReturnType<typeof verifyFixture>>

const data = (reply: Awaited<ReturnType<typeof verifyVerbCmd>>) => {
  if (!reply.ok) throw new Error(reply.error.message)
  return reply.data
}

/** What bun test prints for failing tests, as a check's log holds it. */
const bunOutput = (...names: string[]) =>
  `${names.map((name) => `(fail) ${name} [0.10ms]`).join("\n")}\n\n 0 pass\n ${names.length} fail\n`
const OLD = "old red test"
const BROKEN = "renders overdue badge"
const failing =
  (...names: string[]): CommandRunner =>
  async () => ({ exit: 1, ms: 5, output: bunOutput(...names) })
const passing: CommandRunner = async () => ({ exit: 0, ms: 5, output: "ok\n" })
const checkout = async () => ok<BaseCheckout>({ dir: "/base", remove: async () => {} })

/** The check run on a copy of the base commit, with the result the base gives. */
const onBase = (f: F, runner: CommandRunner) => runBaseCheck(f.ctx, f.task, { runner, checkout })

const checkItems = async (f: F) =>
  (await openItemsOf(f.ctx, await f.reload())).filter((item) => item.source === "check")

describe("red on the base too", () => {
  test("the same check red in the base run is not open, holds nothing, and shows as red on the base", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1, bunOutput(OLD))
    const base = await onBase(f, failing(OLD))
    expect(base.ok && base.data.passed).toBe(false)
    expect(base.ok && base.data.message).toContain("is red on the base too")
    // Recorded as the base run: its own scope, at the base commit, never one of the task's results.
    const records = await readCheckRecords(f.ctx, f.task)
    expect(records.filter((r) => r.scope === "base")).toMatchObject([
      { command: "bun test", exit: 1, ran: true },
    ])
    await f.judge(true, true, { recordChecks: false })
    const task = await f.reload()
    expect(await readVerifyMode(f.ctx, task)).toBe("yours")
    expect(await checkItems(f)).toEqual([])
    expect(await reviewSettled(f.ctx, task)).toBe(true)
    expect(await redProjectChecks(f.ctx, task)).toEqual([])
    // The person's review stays open, and its checks row says red before this change instead of passing.
    expect(data(await verifyBrief(f.ctx, await f.reload())).phase).toBe("final")
    const lane = await checksLaneOf(f.ctx, task, await readCheckRecords(f.ctx, task))
    expect(lane.result).toContain("1 red before this change")
    expect(lane.state).toBe("done")
  })

  test("a base run that is green does not excuse it: the task broke it", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1, bunOutput(OLD))
    await onBase(f, passing)
    const task = await f.reload()
    expect(await checkItems(f)).toHaveLength(1)
    expect(await redProjectChecks(f.ctx, task)).toHaveLength(1)
    expect((await checksLaneOf(f.ctx, task, await readCheckRecords(f.ctx, task))).state).toBe(
      "fail",
    )
  })

  test("a base run for another commit excuses nothing", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1, bunOutput(OLD))
    await onBase(f, failing(OLD))
    const path = (await f.reload()).runtimeDir
    const file = `${path}/checks.json`
    const rows = JSON.parse(await f.ctx.fs.readFile(file)) as { scope: string; revision: string }[]
    for (const row of rows) if (row.scope === "base") row.revision = "an-older-base"
    await f.ctx.fs.writeFile(file, JSON.stringify(rows))
    expect(await checkItems(f)).toHaveLength(1)
  })

  test("a base run that could not run the command (no such script) is not red there", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1, bunOutput(OLD))
    await runBaseCheck(f.ctx, f.task, {
      runner: async () => ({ exit: 1, ms: 5, output: 'error: Script not found "test"\n' }),
      checkout,
    })
    expect(await checkItems(f)).toHaveLength(1)
  })
})

describe("red only now", () => {
  test("the reviewer's pass does not settle it: the pass is withdrawn and the reply names the moves", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1)
    const reply = data(await f.judge(true, true, { recordChecks: false }))
    expect(reply.mode).toBe("fixing")
    const said = String(reply.message)
    expect(said).toContain("check all --base")
    expect(said).toContain("Fix what the task caused within the approved scope")
    expect(said).toContain("a red base run requires the person's decision")
    expect(await reviewSettled(f.ctx, await f.reload())).toBe(false)
  })

  test("a red check run again after the pass is still the task's own", async () => {
    const f = await verifyFixture()
    await f.judge()
    await writeAgentReview(f)
    await f.recordChecks(1)
    const task = await f.reload()
    expect(await reviewSettled(f.ctx, task)).toBe(false)
    // The review is not settled, and the person's approval saves all the same (Max, 10 November 2026).
    expect((await open(f.ctx, task, "final")).ok).toBe(true)
    const approved = await record(f.ctx, task, "approved")
    expect(approved.ok).toBe(true)
  })

  test("`check all` names the moves when a check is red", async () => {
    const f = await verifyFixture(undefined, { checks: false })
    const red = await runCheck(f.ctx, f.task, { kind: "all" }, failing(OLD))
    expect(red.ok && red.data.message).toContain("check all --base")
    const green = await runCheck(f.ctx, f.task, { kind: "all" }, passing)
    expect(green.ok && green.data.message).toBeUndefined()
  })
})

describe("only the tests that also fail on the base are excused", () => {
  test("an old red test plus one the task broke stays open, and names that test", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1, bunOutput(OLD, BROKEN))
    const base = await onBase(f, failing(OLD))
    expect(base.ok && base.data.message).toContain(`1 new failure: ${BROKEN}`)
    const task = await f.reload()
    const [item] = await checkItems(f)
    expect(item?.text).toContain(`1 new failure: ${BROKEN}`)
    expect(item?.text).not.toContain(OLD)
    expect(await redProjectChecks(f.ctx, task)).toHaveLength(1)
    // Review's row shows only what is new; the old failure counts as red on the base.
    const lane = await checksLaneOf(f.ctx, task, await readCheckRecords(f.ctx, task))
    expect(lane.state).toBe("fail")
    expect(lane.result).toContain(`1 new failure: ${BROKEN}`)
    expect(lane.result).toContain("1 red before this change")
    // The reviewer's pass does not settle it: the reply names the new test and the moves.
    const reply = data(await f.judge(true, true, { recordChecks: false }))
    expect(reply.mode).toBe("fixing")
    const said = String(reply.message)
    expect(said).toContain(`1 new failure: ${BROKEN}`)
    expect(said).toContain("1 more also fail on the base")
    expect(said).not.toContain(`: ${OLD}`)
    expect(said).toContain("check all --base")
    expect(await reviewSettled(f.ctx, await f.reload())).toBe(false)
  })

  test("fewer tests failing now than on the base is red on the base", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1, bunOutput(OLD))
    await onBase(f, failing(OLD, "another old test"))
    expect(await checkItems(f)).toEqual([])
    expect(await redProjectChecks(f.ctx, await f.reload())).toEqual([])
  })

  test("a failure the base also has, under another name, is new", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1, bunOutput("badge > renders overdue badge"))
    await onBase(f, failing("renders overdue badge"))
    const [item] = await checkItems(f)
    expect(item?.text).toContain("1 new failure: badge > renders overdue badge")
  })

  test("a run that names no failing test stays open, beside a red base run too", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1, "error: the runner crashed\n")
    const base = await onBase(f, failing(OLD))
    expect(base.ok && base.data.message).toContain("could not be matched by name")
    expect(await checkItems(f)).toHaveLength(1)
    // And the same when the base run names no test.
    const g = await verifyFixture()
    await g.recordChecks(1, bunOutput(OLD))
    await runBaseCheck(g.ctx, g.task, {
      runner: async () => ({ exit: 1, ms: 5, output: "error: the runner crashed\n" }),
      checkout,
    })
    expect(await checkItems(g)).toHaveLength(1)
  })
})

describe("kept red by the person", () => {
  /** Three judged rounds with the check red each time: the fix rounds are used up. */
  async function atTheExit(f: F) {
    let reply = data(await f.judge(true, true, { recordChecks: false }))
    for (const attempt of [1, 2]) {
      expect(reply.mode, `round ${attempt}`).toBe("fixing")
      await verifyVerbCmd(f.ctx, "fix")
      f.commitCode()
      await f.recordChecks(1)
      reply = data(await f.judge(true, true, { recordChecks: false }))
    }
    expect(reply.mode).toBe("fixing")
    const task = await f.reload()
    const { red, excused } = await projectRedState(f.ctx, task)
    return data(
      await legacyVerifyExit(f, {
        revision: await buildRevision(f.ctx, task),
        checks: red.map((row) => ({
          command: row.command,
          fresh: [...newFailures(excused, row)].sort((a, b) => a.localeCompare(b)),
        })),
      }),
    )
  }

  async function answered(f: F, question: Record<string, unknown>, choice: string) {
    const task = await f.reload()
    await appendEvent(f.ctx, task, { event: "gate_approved", from: "plan" })
    await f.clock.sleep(1000)
    const asked = await askQuestion(f.ctx, task, { ...question, recommended: 1 })
    if (!asked.ok) throw new Error(asked.error.message)
    const done = await answerQuestion(f.ctx, task, choice, { via: "app" })
    if (!done.ok) throw new Error(done.error.message)
  }

  test("the exit offers to keep it red, and the person's answer lets Review and Approve through", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1)
    const exit = await atTheExit(f)
    expect(exit.exit).toMatchObject({ reason: "fix_cap" })
    const labels = (exit.question as { choices: { label: string }[] }).choices.map((c) => c.label)
    expect(labels).toContain(EXIT_KEEP)
    // Until the person answers, nothing opens Review.
    expect((await f.reload()).stage).toBe("verify")
    expect(await checkItems(f)).toHaveLength(1)
    await answered(f, exit.question as Record<string, unknown>, EXIT_KEEP)
    const reply = data(await verifyBrief(f.ctx, await f.reload()))
    expect(reply.then_do).toBe("qualitylayer verify keep-red")
    expect(data(await verifyVerbCmd(f.ctx, "keep-red")).phase).toBe("final")
    const task = await f.reload()
    expect(await readVerifyMode(f.ctx, task)).toBe("yours")
    expect(await checkItems(f)).toEqual([])
    expect(await reviewSettled(f.ctx, task)).toBe(true)
    // Review shows the check red, with the person's choice.
    const lane = await checksLaneOf(f.ctx, task, await readCheckRecords(f.ctx, task))
    expect(lane.result).toContain("1 kept red by you")
    expect(lane.state).toBe("done")
    // Approve goes through.
    await writeAgentReview(f)
    expect((await open(f.ctx, task, "final")).ok).toBe(true)
    expect((await record(f.ctx, task, "approved")).ok).toBe(true)
  })

  test("an unreadable red run beside a red base run goes to the person at once, and their Keep lets it through", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1, "src/a.ts:3:1 lint/style/noVar\n")
    const base = await onBase(f, async () => ({
      exit: 1,
      ms: 5,
      output: "src/a.ts:3:1 lint/style/noVar\n",
    }))
    expect(base.ok && base.data.message).toContain("asks the person now")
    // The reviewer's pass: the exit question comes at once, with Keep among its answers, and no fix
    // round is spent on a red no fix can be matched against.
    const exit = data(await f.judge(true, true, { recordChecks: false }))
    expect(exit.exit).toMatchObject({ reason: "red_base" })
    expect(exit.phase).toBe("verify")
    expect((await f.rounds()).judgeRuns).toBe(0)
    const labels = (exit.question as { choices: { label: string }[] }).choices.map((c) => c.label)
    expect(labels).toContain(EXIT_KEEP)
    await answered(f, exit.question as Record<string, unknown>, EXIT_KEEP)
    expect(data(await verifyVerbCmd(f.ctx, "keep-red")).phase).toBe("final")
    expect(await checkItems(f)).toEqual([])
    expect(await reviewSettled(f.ctx, await f.reload())).toBe(true)
  })

  test("a lint, type or build check is never excused without a base run that is red too", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1, "src/a.ts:3:1 lint/style/noVar\n")
    // Not run on the base at all: a fix round, as for any red the task may have caused.
    const reply = data(await f.judge(true, true, { recordChecks: false }))
    expect(reply.mode).toBe("fixing")
    expect(String(reply.message)).toContain("check all --base")
    // A base run that passed does not excuse it either.
    await onBase(f, passing)
    expect(await checkItems(f)).toHaveLength(1)
  })

  test("the choice covers the revision it was made on: new code that is red is a new decision", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1)
    const exit = await atTheExit(f)
    await answered(f, exit.question as Record<string, unknown>, EXIT_KEEP)
    await verifyBrief(f.ctx, await f.reload())
    await verifyVerbCmd(f.ctx, "keep-red")
    expect(await checkItems(f)).toEqual([])
    f.commitCode()
    await f.recordChecks(1)
    expect(await checkItems(f)).toHaveLength(1)
  })

  test("`verify keep-red` without that answer changes nothing", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1)
    const exit = await atTheExit(f)
    const early = await verifyVerbCmd(f.ctx, "keep-red")
    expect(early.ok).toBe(false)
    await answered(f, exit.question as Record<string, unknown>, "Stop the task")
    expect((await verifyVerbCmd(f.ctx, "keep-red")).ok).toBe(false)
    expect(await checkItems(f)).toHaveLength(1)
  })

  test("a task whose open points are not a red check does not offer it", async () => {
    const f = await verifyFixture()
    let reply = data(await f.judge(false))
    for (const attempt of [1, 2]) {
      expect(reply.mode, `round ${attempt}`).toBe("fixing")
      await verifyVerbCmd(f.ctx, "fix")
      f.commitCode()
      reply = data(await f.judge(false))
    }
    expect(reply.mode).toBe("fixing")
    const labels = labelsOf(data(await legacyVerifyExit(f)))
    expect(labels).not.toContain(EXIT_KEEP)
  })
})

// ---------------------------------------------------------------------------------------------------
// Regressions from the independent review of this work (probes P1 to P13).

/** Exercise the historical reply record after three genuine red judgements. */
async function reachExit(f: F, output?: string) {
  let reply = data(await f.judge(true, true, { recordChecks: false }))
  for (const attempt of [1, 2]) {
    expect(reply.mode, `round ${attempt}`).toBe("fixing")
    await verifyVerbCmd(f.ctx, "fix")
    f.commitCode()
    await f.recordChecks(1, output)
    reply = data(await f.judge(true, true, { recordChecks: false }))
  }
  expect(reply.mode).toBe("fixing")
  const task = await f.reload()
  const { red, excused } = await projectRedState(f.ctx, task)
  return data(
    await legacyVerifyExit(f, {
      revision: await buildRevision(f.ctx, task),
      checks: red.map((row) => ({
        command: row.command,
        fresh: [...newFailures(excused, row)].sort((a, b) => a.localeCompare(b)),
      })),
    }),
  )
}

/** The person's answer to the exit question, as the App records it; `unsure` is Not sure. */
async function answerExit(f: F, question: Record<string, unknown>, choice: string, unsure = false) {
  const task = await f.reload()
  await appendEvent(f.ctx, task, { event: "gate_approved", from: "plan" })
  await f.clock.sleep(1000)
  const labels = (question.choices as { label: string }[]).map((c) => c.label)
  const asked = await askQuestion(f.ctx, task, {
    ...question,
    recommended: unsure ? labels.indexOf(EXIT_KEEP) : 1,
  })
  if (!asked.ok) throw new Error(asked.error.message)
  const done = await answerQuestion(f.ctx, task, unsure ? "not sure" : choice, {
    via: "app",
    ...(unsure ? { unsure: true } : {}),
  })
  if (!done.ok) throw new Error(done.error.message)
}

const labelsOf = (reply: { question?: unknown }) =>
  ((reply.question as { choices: { label: string }[] }).choices ?? []).map((c) => c.label)

describe("Keep is the person's explicit choice for the code that is red now", () => {
  test("P1: Not sure, which picks the agent's recommendation, never keeps a check red", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1)
    const exit = await reachExit(f)
    await answerExit(f, exit.question as Record<string, unknown>, EXIT_KEEP, true)
    // `verify keep-red` refuses, and the task stays in Verify with the check open.
    const refused = await verifyVerbCmd(f.ctx, "keep-red")
    expect(refused.ok).toBe(false)
    expect((await f.reload()).stage).toBe("verify")
    expect(await checkItems(f)).toHaveLength(1)
    // Verify asks the question again, under a new id: only choosing Keep themselves counts.
    const again = data(await verifyBrief(f.ctx, await f.reload()))
    expect(again.then_do).not.toBe("qualitylayer verify keep-red")
    expect((again.question as { id: string }).id).toMatch(/-r1$/)
    expect(labelsOf(again)).toContain(EXIT_KEEP)
    expect(String(again.instructions)).toContain("Not sure")
    await answerExit(f, again.question as Record<string, unknown>, EXIT_KEEP)
    expect(data(await verifyVerbCmd(f.ctx, "keep-red")).phase).toBe("final")
  })

  test("P2: a Keep given for code that has changed since is spent, and what is red now is a new decision", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1)
    const exit = await reachExit(f)
    await answerExit(f, exit.question as Record<string, unknown>, EXIT_KEEP)
    // After the person answered, the code changes and the check is red again at a new revision.
    f.commitCode()
    await f.recordChecks(1)
    const refused = await verifyVerbCmd(f.ctx, "keep-red")
    expect(refused.ok).toBe(false)
    expect(refused.ok ? [] : missingOf(refused.error).map((m) => m.move)).toContain(
      "qualitylayer verify judge",
    )
    expect((await f.reload()).stage).toBe("verify")
    expect(await checkItems(f)).toHaveLength(1)
    expect(await readVerifyExit(f.ctx, await f.reload())).toBeNull()
    expect(
      (await readEvents(f.ctx, await f.reload())).some((e) => e.event === "check_kept_red"),
    ).toBe(false)
    // The way on is open: the red check is withdrawn like any other.
    expect(data(await verifyBrief(f.ctx, await f.reload())).phase).toBe("verify")
  })

  test("P2: the same code but different failing tests is a new decision too", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1, bunOutput(OLD, BROKEN))
    await onBase(f, failing(OLD))
    const exit = await reachExit(f, bunOutput(OLD, BROKEN))
    await answerExit(f, exit.question as Record<string, unknown>, EXIT_KEEP)
    await f.recordChecks(1, bunOutput(OLD, BROKEN, "a third test"))
    const refused = await verifyVerbCmd(f.ctx, "keep-red")
    expect(refused.ok).toBe(false)
    expect(await checkItems(f)).toHaveLength(1)
  })

  test("P6: Keep is not offered while other points still fail, or for a slice or task check", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1)
    let reply = data(await f.judge(false, true, { recordChecks: false }))
    for (const attempt of [1, 2]) {
      expect(reply.mode, `round ${attempt}`).toBe("fixing")
      await verifyVerbCmd(f.ctx, "fix")
      f.commitCode()
      await f.recordChecks(1)
      reply = data(await f.judge(false, true, { recordChecks: false }))
    }
    expect(reply.mode).toBe("fixing")
    expect(labelsOf(data(await legacyVerifyExit(f)))).not.toContain(EXIT_KEEP)
    // A red slice check is an open item Keep cannot cover.
    const g = await verifyFixture()
    const sliceRed = {
      scope: "slice 1",
      command: "bun test",
      exit: 1,
      revision: await (await import("../../src/core/gate/revision.ts")).buildRevision(
        g.ctx,
        await g.reload(),
      ),
      at: g.clock.now(),
      ran: true,
    }
    await g.ctx.fs.writeFile(
      `${(await g.reload()).runtimeDir}/checks.json`,
      JSON.stringify([sliceRed]),
    )
    const items = await checkItems(g)
    expect(items.map((i) => i.scope)).toEqual(["slice 1"])
  })
})

describe("a red run is excused only when it ended the ordinary way and can be read", () => {
  const patchLast = async (f: F, patch: Record<string, unknown>) => {
    const file = `${(await f.reload()).runtimeDir}/checks.json`
    const rows = JSON.parse(await f.ctx.fs.readFile(file)) as Record<string, unknown>[]
    Object.assign(rows[rows.length - 1] ?? {}, patch)
    await f.ctx.fs.writeFile(file, JSON.stringify(rows))
  }

  test("P11: a run that timed out is never red on the base, whatever it printed", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1, bunOutput(OLD))
    await patchLast(f, { timedOut: true, timeoutMs: 900000, exit: null })
    await onBase(f, failing(OLD))
    expect(await redProjectChecks(f.ctx, await f.reload())).toHaveLength(1)
  })

  test("a run killed by a signal, or that did none of its work, is never red on the base", async () => {
    for (const patch of [
      { exit: 137 },
      { exit: 127 },
      { notRun: "command not found (exit 127)" },
    ]) {
      const f = await verifyFixture()
      await f.recordChecks(1, bunOutput(OLD))
      await patchLast(f, patch)
      await onBase(f, failing(OLD))
      expect(await redProjectChecks(f.ctx, await f.reload()), JSON.stringify(patch)).toHaveLength(1)
    }
    // A base run that was killed proves nothing either.
    const g = await verifyFixture()
    await g.recordChecks(1, bunOutput(OLD))
    await runBaseCheck(g.ctx, g.task, {
      runner: async () => ({ exit: 137, ms: 5, output: bunOutput(OLD) }),
      checkout,
    })
    expect(await redProjectChecks(g.ctx, await g.reload())).toHaveLength(1)
  })

  test("P12: a trimmed log may have lost a failure, so it is unread and excuses nothing", async () => {
    const f = await verifyFixture()
    const trimmed = `(fail) ${OLD} [3ms]\n[Earlier command output was trimmed to keep this log within its resource budget.]\n1 tests failed\n`
    await f.recordChecks(1, trimmed)
    await onBase(f, failing(OLD))
    expect(await redProjectChecks(f.ctx, await f.reload())).toHaveLength(1)
    // Unread, so the person is asked at once: a fix round cannot say what the task broke.
    const exit = data(await f.judge(true, true, { recordChecks: false }))
    expect(exit.exit).toMatchObject({ reason: "red_base" })
  })

  test("a changed manifest or lockfile makes the base run unfair: nothing is excused, and the reply says why", async () => {
    for (const file of [
      "package.json",
      "qualitylayer/bun.lock",
      "package-lock.json",
      "yarn.lock",
      "pnpm-lock.yaml",
      "pyproject.toml",
      "requirements-dev.txt",
      "Cargo.toml",
      "Cargo.lock",
      "go.mod",
      "go.sum",
    ]) {
      const f = await verifyFixture()
      await f.recordChecks(1, bunOutput(OLD))
      f.touch(file)
      const base = await onBase(f, failing(OLD))
      expect(base.ok && base.data.message, file).toContain(`${file} changed since the base`)
      expect(await redProjectChecks(f.ctx, await f.reload()), file).toHaveLength(1)
    }
    // Source files alone leave the base run fair.
    const g = await verifyFixture()
    await g.recordChecks(1, bunOutput(OLD))
    g.touch("src/main.ts", "README.md")
    await onBase(g, failing(OLD))
    expect(await redProjectChecks(g.ctx, await g.reload())).toEqual([])
  })

  test("with the revision unreadable nothing can be called excused: a red check counts", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1, bunOutput(OLD))
    await onBase(f, failing(OLD))
    expect(await redProjectChecks(f.ctx, await f.reload())).toEqual([])
    // The recorded base goes missing: buildRevision cannot be read.
    await patchReadme(f.ctx, await f.reload(), { base: "" })
    expect(await redProjectChecks(f.ctx, await f.reload())).toHaveLength(1)
  })
})

describe("one rule for the final gate and the open items", () => {
  test("P13: a required line skipped with a reason leaves no open item, and the walk settles at Review", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1)
    const task = await f.reload()
    await f.ctx.fs.mkdir(task.runtimeDir)
    await f.ctx.fs.writeFile(
      `${task.runtimeDir}/required-lines.json`,
      JSON.stringify({
        lines: [{ step: "verify", n: 1, run: "bun test" }],
        records: { "verify 1": { state: "skipped", note: "any reason" } },
      }),
    )
    const reply = data(await f.judge(true, true, { recordChecks: false }))
    expect(reply.phase).toBe("final")
    const stages: string[] = []
    for (let i = 0; i < 4; i++) {
      stages.push(
        `${data(await verifyBrief(f.ctx, await f.reload())).phase}/${(await f.reload()).stage}`,
      )
    }
    expect(stages).toEqual(Array(4).fill("final/verify"))
    expect(await checkItems(f)).toEqual([])
    expect(await reviewSettled(f.ctx, await f.reload())).toBe(true)
  })
})

describe("the exit question is QualityLayer's own", () => {
  test("an agent that writes the question itself still stores the exit's words and choices", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1)
    const exit = await reachExit(f)
    const own = exit.question as { id: string; choices: { label: string }[]; question: string }
    // The agent drops the choices it dislikes and rewrites the question, keeping the id.
    const written = JSON.stringify({
      id: own.id,
      question: "Just approve?",
      choices: [{ label: EXIT_KEEP }],
      recommended: 0,
      why: "it is only a flaky test",
    })
    const task = await f.reload()
    const asked = await askQuestion(
      f.ctx,
      task,
      await asExitQuestion(f.ctx, task, JSON.parse(written)),
    )
    if (!asked.ok) throw new Error(asked.error.message)
    const stored = await openQuestion(f.ctx, task)
    if (stored === null) throw new Error("the exit question was not stored")
    expect(stored.question).toBe(own.question)
    expect(stored.choices.map((c) => c.label)).toEqual(own.choices.map((c) => c.label))
    // Its line of evidence and its recommendation stay.
    expect(stored.why).toBe("it is only a flaky test")
    expect(stored.recommended).toBe(0)
  })
})

describe("direct Keep answers and unrunnable base regressions (QL-51/QL-52)", () => {
  test("verify keep-red works from fixing mode when the person answered Keep to an agent question or in chat", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1, "src/a.ts:3:1 lint/style/noVar\n")
    // Passing judge is withdrawn into fixing mode because of the red check.
    const withdrawn = data(await f.judge(true, true, { recordChecks: false }))
    expect(withdrawn.mode).toBe("fixing")

    // Without a Keep answer, verify keep-red refuses with a non-circular question move (not verify judge).
    const before = await verifyVerbCmd(f.ctx, "keep-red")
    expect(before.ok).toBe(false)
    expect(before.ok ? [] : missingOf(before.error).map((m) => m.move)[0]).toContain("question ask")

    // The person answers "Keep it red and review it" to a direct agent question in the App.
    const task = await f.reload()
    await f.clock.sleep(1000)
    const asked = await askQuestion(f.ctx, task, {
      id: "agent-red-check",
      question: "Lint check is red on pre-existing code. How should we proceed?",
      choices: [{ label: EXIT_KEEP }, { label: "One more fix round" }, { label: "Stop the task" }],
      recommended: 0,
    })
    if (!asked.ok) throw new Error(asked.error.message)
    const done = await answerQuestion(f.ctx, task, EXIT_KEEP, { via: "app" })
    if (!done.ok) throw new Error(done.error.message)

    // verify keep-red now accepts the person's Keep answer from fixing mode and opens Review.
    const kept = data(await verifyVerbCmd(f.ctx, "keep-red"))
    expect(kept.phase).toBe("final")
    expect(await readVerifyMode(f.ctx, await f.reload())).toBe("yours")
    expect(await checkItems(f)).toEqual([])
  })

  test("a repeated withdrawal on unchanged red checks opens red_check exit instead of looping", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1, "src/a.ts:3:1 lint/style/noVar\n")
    const first = data(await f.judge(true, true, { recordChecks: false }))
    expect(first.mode).toBe("fixing")
    // Calling verify judge again on the exact same unchanged red check opens an exit with Keep.
    const second = data(await verifyVerbCmd(f.ctx, "judge"))
    expect(second.exit).toMatchObject({ reason: "red_check" })
    expect(labelsOf(second)).toContain(EXIT_KEEP)
  })

  test("an unrunnable base check (notRun) is treated as unmatched so Verify asks with Keep instead of dead-ending", async () => {
    const f = await verifyFixture()
    await f.recordChecks(1, "pnpm check failed\n")
    const base = await runBaseCheck(f.ctx, f.task, {
      runner: async () => ({ exit: 1, ms: 5, output: 'error: Script not found "check"\n' }),
      checkout,
    })
    expect(base.ok && base.data.message).toContain("base not runnable")
    const exit = data(await f.judge(true, true, { recordChecks: false }))
    expect(exit.exit).toMatchObject({ reason: "red_base" })
    expect(labelsOf(exit)).toContain(EXIT_KEEP)
  })
})
