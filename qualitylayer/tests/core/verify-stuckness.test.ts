// Verify and Review states where an agent is blocked or goes in circles (Max, 9 November 2026:
// QualityLayer is "helpful as a kind of opinion to the agent, but it shouldn't block it or make the
// agent go in circles"). The only hard limits are the person's authority, honest evidence and the
// approved scope changing by a visible amendment; every other refusal is guidance, and every state
// must offer a move the agent can take on its own. Each test below walks one state the way an agent
// meets it and asserts the way out. They are written to FAIL until the state is fixed; the comment
// on each names the code that corners the agent. A walk that ends at a question only the person can
// answer is no failure: that is a hard limit by design.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { type CommandRunner, runCheck } from "../../src/core/checks.ts"
import { runBaseCheck } from "../../src/core/checks-base.ts"
import { writeConfig } from "../../src/core/config.ts"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import { open, reviewSettled, saveDecision } from "../../src/core/gate/gate.ts"
import { recordEdits } from "../../src/core/git/session-edits.ts"
import { reportProgress } from "../../src/core/helpers.ts"
import { markResolved, recordNeed } from "../../src/core/need/need.ts"
import { verifyBrief } from "../../src/core/next/verify.ts"
import { verifyVerbCmd } from "../../src/core/next.ts"
import { openItemsOf } from "../../src/core/open-items.ts"
import { askQuestion } from "../../src/core/task/question.ts"
import { readVerifyMode } from "../../src/core/task/verify-mode.ts"
import { recordVerdict } from "../../src/core/verdicts.ts"
import { ok } from "../../src/ctx.ts"
import { cardsPath } from "../helpers/cardFiles.ts"
import { iterationBlock } from "../helpers/fixtures.ts"
import { verifyFixture, writeAgentVerify as writeAgentReview } from "../helpers/verifyFixture.ts"

type F = Awaited<ReturnType<typeof verifyFixture>>
type Reply = Awaited<ReturnType<typeof verifyVerbCmd>>

/** Verify's reply as it stands (`brief verify`'s payload). */
const verifyNow = async (f: F): Promise<Reply> => verifyBrief(f.ctx, await f.reload())

/** What an old `next` with these words asked for: the brief, or the verb. */
const say = (f: F, words: string): Promise<Reply> =>
  words === "judge" ? verifyVerbCmd(f.ctx, "judge") : verifyNow(f)

const data = (reply: Reply) => {
  if (!reply.ok) throw new Error(`${reply.error.code}: ${reply.error.message}`)
  return reply.data
}

/** The reply in a line, for the failure message of an assertion about a walk. */
const line = (reply: Reply): string =>
  reply.ok
    ? JSON.stringify({
        phase: reply.data.phase,
        command: reply.data.command,
        then_do: reply.data.then_do,
        assignment: typeof reply.data.assignment === "string" ? "assigned" : undefined,
        errors: (reply.data.errors as { rule: string }[] | undefined)?.map((e) => e.rule),
        exit: (reply.data.exit as { reason?: string } | undefined)?.reason,
        message: reply.data.message,
      })
    : `${reply.error.code}: ${reply.error.message}`

/** A passing judge block for an assignment, written where its brief says (what a judge helper does). */
async function writeJudgeBlock(f: F, payload: Record<string, unknown>) {
  const n = Number(payload.iteration)
  const path = String(payload.record_in)
  await f.ctx.fs.mkdir(String(payload.evidence))
  await f.ctx.fs.writeFile(
    join(String(payload.evidence), `it${n}-runtime.txt`),
    "Command: app --version\nOutput: 1.0.0\nExit: 0\n",
  )
  const proof = `evidence/it${n}-runtime.txt`
  const block = iterationBlock(n, true, false, `it${n}-runtime.txt`)
    .replaceAll("all steps as expected", `all steps as expected — \`${proof}\``)
    .replaceAll("observed on the built binary", `observed on the built binary — \`${proof}\``)
    .replaceAll("unknown flag exits 1", `unknown flag exits 1 — \`${proof}\``)
    .replace(
      `### Iteration ${n}`,
      `### Iteration ${n}\n\n**Assignment:** ${String(payload.assignment)}`,
    )
  await f.ctx.fs.writeFile(
    path,
    appendToSection(await f.ctx.fs.readFile(path), "Verification", block),
  )
}

/** The judge helpers an assignment started finish: their `progress done`. */
async function judgesFinish(f: F, payload: Record<string, unknown>) {
  const helpers = (payload.helpers ?? (payload.helper ? [payload.helper] : [])) as {
    id?: string
  }[]
  for (const helper of helpers)
    if (helper.id !== undefined) await reportProgress(f.ctx, helper.id, "done")
}

/** A fixture whose project checks the test records itself, with a runner the test controls. */
async function checked() {
  const f = await verifyFixture(undefined, { checks: false })
  const exits: Record<string, number> = {}
  const runner: CommandRunner = async (command) => ({
    exit: exits[command] ?? 0,
    ms: 1200,
    output: `ran ${command}\n`,
  })
  const checkAll = (use: CommandRunner = runner) => runCheck(f.ctx, f.task, { kind: "all" }, use)
  const failAndFix = async () => {
    await f.judge(false, true, { recordChecks: false })
    await verifyVerbCmd(f.ctx, "fix")
    f.commitCode()
  }
  return { f, exits, runner, checkAll, failAndFix }
}

describe("a judged round the harness refuses to let Review keep", () => {
  // open-items.ts lists a red project check at the current revision as an open item, and gate.ts
  // `reviewSettled` needs no open item. A red gate is a red gate (Max, 9 November 2026): the
  // reviewer's verdict alone does not excuse it. With nothing the task can change (the check is red
  // on its base commit too, recorded by `check all --base`), it is not open, and Review → Verify →
  // Review no longer repeats. tests/core/verify-red-check.test.ts has the check the task broke.
  test("a project check that is red on the base too does not bounce the task between Review and Verify", async () => {
    const f = await verifyFixture()
    // One old test fails, now and on the base: the same name in both runs.
    const failed = "(fail) an old test [0.10ms]\n\n 0 pass\n 1 fail\n"
    await f.recordChecks(1, failed)
    const base = await runBaseCheck(f.ctx, f.task, {
      runner: async () => ({ exit: 1, ms: 5, output: failed }),
      checkout: async () => ok({ dir: "/base", remove: async () => {} }),
    })
    expect(base.ok && base.data.passed).toBe(false)
    await f.judge(true, true, { recordChecks: false })
    await writeAgentReview(f)
    expect(await readVerifyMode(f.ctx, await f.reload())).toBe("yours")
    const seen: string[] = []
    for (const words of ["", "judge", "", "judge", ""]) {
      await say(f, words)
      seen.push(String(await readVerifyMode(f.ctx, await f.reload())))
    }
    expect(seen, "the review flips to Verify and back on every call").toEqual(
      Array(5).fill("yours"),
    )
    expect(await reviewSettled(f.ctx, await f.reload())).toBe(true)
  })

  // verify-exit.ts `pendingExit` lifts an exit whose cause is gone but leaves the question the agent
  // asked for it. open-items.ts counts that open question, `reviewSettled` stays false, `reviewNext`
  // does not recheck while a question is open, and Approve answers "ask the agent to continue" while
  // `next` only returns the Review again. `question cancel --id` is the way out; no reply names it.
  test("the exit question of a lifted exit does not hold the final approval", async () => {
    const f = await verifyFixture()
    const task = await f.reload()
    const outline = cardsPath(task.dir)
    await f.ctx.fs.writeFile(
      outline,
      (await f.ctx.fs.readFile(outline)).replace(/- \[x\] T2\b/, "- [ ] T2"),
    )
    await recordNeed(f.ctx, task, {
      for: "T2",
      kind: "account",
      words: "A private test account. Only its owner can create it.",
    })
    const exit = data(await f.judge(true))
    expect(exit.exit).toMatchObject({ reason: "person_needed" })
    const asked = await askQuestion(f.ctx, task, {
      ...(exit.question as Record<string, unknown>),
      recommended: 1,
    })
    expect(asked.ok).toBe(true)
    // The person did what the need asked; the agent checks it and the exit is gone.
    expect((await markResolved(f.ctx, task, "T2")).ok).toBe(true)
    await f.ctx.fs.writeFile(
      outline,
      (await f.ctx.fs.readFile(outline)).replace("- [ ] T2", "- [x] T2"),
    )
    expect(data(await verifyNow(f)).phase).toBe("final")
    const reviewing = await f.reload()
    const open = (await openItemsOf(f.ctx, reviewing)).map((item) => `${item.source}:${item.id}`)
    expect(open, "an obsolete Verify question is still open").toEqual([])
    expect(await reviewSettled(f.ctx, reviewing)).toBe(true)
  })
})

describe("a judge's record the harness cannot read, whoever wrote it", () => {
  // next/verify.ts `explicitReassignment` replaces one unmatched block only. verification.ts
  // `verificationErrors` checks the LAST block against the current assignment, so a stale judge that
  // writes after the current one leaves two blocks and the valid one is never read: every reply is
  // "Cannot read the judge's record" with `then_do: next "judge"`, which refuses again. verify.md
  // forbids rewriting another reviewer's block, so the agent has no move.
  test("a stale judge's late block does not hide the current judge's valid block", async () => {
    const f = await verifyFixture()
    const stale = data(await verifyVerbCmd(f.ctx, "judge"))
    // Its helper stopped without a record: asked again, `verify judge` replaces it (a judge at work
    // is never replaced).
    await judgesFinish(f, stale)
    const current = data(await verifyVerbCmd(f.ctx, "judge"))
    expect(current.assignment).not.toBe(stale.assignment)
    await writeJudgeBlock(f, current)
    await writeJudgeBlock(f, stale)
    await judgesFinish(f, stale)
    await judgesFinish(f, current)
    const replies: Reply[] = []
    for (const words of ["", "judge", ""]) {
      replies.push(await say(f, words))
      if ((await readVerifyMode(f.ctx, await f.reload())) === "yours") break
    }
    const last = replies.at(-1) as Reply
    const moved =
      (await readVerifyMode(f.ctx, await f.reload())) === "yours" ||
      replies.some((reply) => reply.ok && typeof reply.data.assignment === "string")
    expect(moved, `three replies and no way on: ${replies.map(line).join(" | ")}`).toBe(true)
    expect(last.ok).toBe(true)
  })

  // verdicts.ts `recordVerdict`: a judge whose assignment was replaced is told to "run
  // `qualitylayer next`". A judge helper never runs `next` (it reads and counts the round); the move
  // for it is to stop, and the message should say that the assignment was replaced.
  test("a judge whose assignment was replaced is told to stop, not to run next", async () => {
    const f = await verifyFixture()
    const replaced = data(await verifyVerbCmd(f.ctx, "judge"))
    await judgesFinish(f, replaced)
    expect(data(await verifyVerbCmd(f.ctx, "judge")).assignment).not.toBe(replaced.assignment)
    const refused = await recordVerdict(f.ctx, f.task, {
      assignment: String(replaced.assignment),
      item: "review",
      verdict: "pass",
      text: "the diff is fine",
    })
    expect(refused.ok).toBe(false)
    const message = refused.ok ? "" : refused.error.message
    expect(message).toMatch(/replaced|superseded|no longer current/i)
    expect(message).not.toContain("qualitylayer next")
  })
})

describe("project checks the harness will not accept as recorded", () => {
  // next/verify-exit.ts `pendingExit` lifts an exit only for an answer, a need that is done or a
  // release that can be redeployed; `check_budget` has no "gone" case. The `check all` reply tells the
  // agent to set QUALITYLAYER_CHECK_TIMEOUT_MS and rerun, the rerun passes on the same source, and
  // `next` still returns the old exit whose only answers are "change Done means" and "stop".
  test("a check that timed out and then passes on the same source lifts the check_budget exit", async () => {
    const { f, checkAll, failAndFix } = await checked()
    await checkAll()
    await failAndFix()
    data(await f.judge(true, true, { recordChecks: false }))
    await checkAll(async () => ({ exit: null, ms: 5, output: "", timedOut: true }))
    const exit = data(await verifyNow(f))
    expect(exit.exit).toMatchObject({ reason: "check_budget" })
    expect((await checkAll()).ok).toBe(true)
    const replies: Reply[] = []
    for (let i = 0; i < 2; i++) replies.push(await verifyNow(f))
    expect(
      await readVerifyMode(f.ctx, await f.reload()),
      `the green rerun is ignored: ${replies.map(line).join(" | ")}`,
    ).toBe("yours")
  })

  // checks.ts `runCheck` records a run whose inputs changed while it ran without a key, and
  // `checksSatisfied` needs a key, so `next` answers "No project check is recorded for the current
  // source" after every run while the `check all` reply says "Keep the recorded result". A command
  // that touches a file the build owns (a snapshot, a generated file, a formatter) never gets a key.
  test("a check that passed but changed its own inputs does not send the agent to rerun it for ever", async () => {
    const { f, checkAll } = await checked()
    let touched = 0
    const touching: CommandRunner = async () => {
      f.fs.files.set("/repo/src/main.ts", `// touched ${++touched}\n`)
      return { exit: 0, ms: 10, output: "ok\n" }
    }
    let reply: Reply | undefined
    for (let i = 0; i < 3; i++) {
      const run = await checkAll(touching)
      expect(run.ok && run.data.passed).toBe(true)
      reply = await verifyVerbCmd(f.ctx, "judge")
    }
    const last = data(reply as Reply)
    expect(
      typeof last.assignment === "string" || last.command !== "qualitylayer verify --json",
      `three recorded runs and \`next\` still says: ${line(reply as Reply)}`,
    ).toBe(true)
  })

  // The session-grade task (9 November 2026): `check all` passed, then `next judge` answered "the
  // source changed after typecheck last ran" and sent the agent back to `check all`, three times,
  // because the checks' inputs moved between the two calls. Whatever moves them (another session's
  // edit in a shared checkout, here a build file), the agent did what `next` asked; the second
  // `next judge` must assign the judge with the runs as recorded.
  test("inputs that move between `check all` and `next judge` do not send the agent round for ever", async () => {
    const { f, checkAll } = await checked()
    let moved = 0
    const replies: Reply[] = []
    for (let i = 0; i < 3; i++) {
      const run = await checkAll()
      expect(run.ok && run.data.passed).toBe(true)
      f.fs.files.set("/repo/src/main.ts", `// another session's edit ${++moved}\n`)
      const reply = await verifyVerbCmd(f.ctx, "judge")
      replies.push(reply)
      if (reply.ok && typeof reply.data.assignment === "string") break
    }
    const last = replies.at(-1) as Reply
    expect(
      last.ok && typeof last.data.assignment === "string",
      `next judge kept asking for check all: ${replies.map(line).join(" | ")}`,
    ).toBe(true)
    expect(replies.length, replies.map(line).join(" | ")).toBeLessThanOrEqual(2)
  })

  // The way out above is for inputs that moved without the agent. When the task's own session
  // edited its code after the checks ran, the checks never saw that code: `next judge` asks again.
  test("an edit of the task's own session after the checks still needs a new run", async () => {
    const { f, checkAll } = await checked()
    expect((await checkAll()).ok).toBe(true)
    f.fs.files.set("/repo/src/main.ts", "// moved\n")
    expect(data(await verifyVerbCmd(f.ctx, "judge")).command).toBe("qualitylayer verify --json")
    expect((await checkAll()).ok).toBe(true)
    f.fs.files.set("/repo/src/main.ts", "// the agent's own edit\n")
    await recordEdits(f.ctx, {
      repo: { id: f.task.repoId, root: f.task.repoRoot },
      key: "the-build-session",
      task: f.task.slug,
      cwd: f.task.repoRoot,
      paths: ["src/main.ts"],
    })
    const reply = await verifyVerbCmd(f.ctx, "judge")
    expect(reply.ok && reply.data.command, line(reply)).toBe("qualitylayer verify --json")
    expect((await checkAll()).ok).toBe(true)
    const judged = await verifyVerbCmd(f.ctx, "judge")
    expect(judged.ok && typeof judged.data.assignment, line(judged)).toBe("string")
  })

  // checks.ts `checkKey` hashes the PATH of the calling process. A check run by one session and read
  // by another with a different PATH (two agents on one task, an activated virtualenv, `nvm use`, the
  // App's server) is "not recorded for the current source" although nothing in the source changed.
  test("a PATH that differs between the check and `next` does not void the check", async () => {
    const f = await verifyFixture(undefined, { checks: false })
    await runCheck(f.ctx, f.task, { kind: "all" }, async () => ({ exit: 0, ms: 5, output: "ok\n" }))
    const here = data(await verifyVerbCmd(f.ctx, "judge"))
    expect(typeof here.assignment).toBe("string")
    const elsewhere = {
      ...f.ctx,
      env: {
        ...f.ctx.env,
        get: (name: string) => (name === "PATH" ? "/another/session/bin" : f.ctx.env.get(name)),
      },
    }
    const reply = await verifyVerbCmd(elsewhere as typeof f.ctx, "judge")
    expect(reply.ok && reply.data.command, line(reply)).not.toBe("qualitylayer verify --json")
  })
})

describe("replies that name no command", () => {
  // gate.ts `openUnlocked`: after the person approved and settlement did not finish, `gate open
  // final` answers "retry its completion without approving again" and names nothing. The command that
  // completes it is `qualitylayer ship` (next.ts `applyDecision` settles a decided gate).
  test("`gate open final` after a recorded approval names the command that completes it", async () => {
    const f = await verifyFixture()
    await f.judge()
    await writeAgentReview(f)
    const reviewing = await f.reload()
    expect((await open(f.ctx, reviewing, "final")).ok).toBe(true)
    // The approval saved and not yet applied (a closing that was cut off): `record` applies at once.
    expect((await saveDecision(f.ctx, reviewing, "approved")).ok).toBe(true)
    const again = await open(f.ctx, reviewing, "final")
    expect(again.ok).toBe(false)
    expect(again.ok ? "" : again.error.message).toContain("qualitylayer ship")
  })
})

test("a red check whose inputs moved afterwards still keeps the task from Review when nobody reviews it", async () => {
  const f = await verifyFixture(undefined, { checks: false })
  await writeConfig(f.ctx, { independentReview: { enabled: false } })
  const asked = await verifyNow(f)
  expect(asked.ok && asked.data.command).toBe("qualitylayer verify --json")
  const red: CommandRunner = async () => ({ exit: 1, ms: 1200, output: "(fail) a test\n 1 fail\n" })
  await runCheck(f.ctx, f.task, { kind: "all" }, red)
  f.changeCode("+another session's edit\n")
  await verifyNow(f)
  expect(await readVerifyMode(f.ctx, await f.reload())).not.toBe("yours")
})
