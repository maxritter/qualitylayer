// The "no circling" property for Verify (Max, 9 November 2026): whatever plausible thing goes
// wrong, an agent that runs the command each reply names reaches the person's review and approval,
// or ends at a question only the person can answer, within a bounded number of calls, and no reply
// comes back unchanged three times. The agent below is naive on purpose: it runs `then_do`, `command`,
// a refusal's first move and an assignment exactly as the replies name them, and uses no knowledge
// of the harness. Each scenario injects one adversarial but plausible event. A walk that stops at a
// Verify exit question is a person's wait (a hard limit) unless the scenario's agent has removed the
// cause the exit names; then the exit coming back is circling.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { type CommandRunner, runCheck } from "../../src/core/checks.ts"
import { runBaseCheck } from "../../src/core/checks-base.ts"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import { resolveComments } from "../../src/core/gate/comments.ts"
import { open, record, wait } from "../../src/core/gate/gate.ts"
import { openGate } from "../../src/core/gate/gate-types.ts"
import { reportProgress } from "../../src/core/helpers.ts"
import { markResolved, recordNeed } from "../../src/core/need/need.ts"
import { missingOf } from "../../src/core/next/refusal.ts"
import { EXIT_KEEP } from "../../src/core/next/verify-exit.ts"
import { brief, compass, verifyVerbCmd } from "../../src/core/next.ts"
import { answerQuestion, askQuestion } from "../../src/core/task/question.ts"
import { appendEvent } from "../../src/core/task/store.ts"
import { readVerifyMode } from "../../src/core/task/verify-mode.ts"
import { type Ctx, ok, type Result } from "../../src/ctx.ts"
import { cardsPath } from "../helpers/cardFiles.ts"
import { iterationBlock } from "../helpers/fixtures.ts"
import { verifyFixture, writeAgentVerify as writeAgentReview } from "../helpers/verifyFixture.ts"

type F = Awaited<ReturnType<typeof verifyFixture>>
type Data = Record<string, unknown>

type Judge = "pass" | "fail" | "environment" | "never" | "late-stale"

type Scenario = {
  /** How the fixture starts. */
  setup?: (f: F) => Promise<void>
  /** What the judge helper writes for its nth assignment. */
  judge?: (attempt: number) => Judge
  /** How the nth `qualitylayer check all` runs. */
  check?: (attempt: number, f: F) => CommandRunner
  /** The context `next` runs in, for a session whose environment differs from the check's. */
  nextCtx?: (f: F) => Ctx
  /** The agent removes the cause a Verify exit names; false when it can do nothing about it. */
  afterExit?: (f: F, exit: Data) => Promise<boolean>
  /** The person asks for a change once at the final gate. */
  feedback?: boolean
  /** The agent changes nothing for that request and only runs a check or a judgement again. */
  untouched?: string
  /** The walk ends at the person's question, not at the approval. */
  ends: "shipped" | "question"
  /** A stale judge's assignment, kept from `setup`, written after the current judge's record. */
  stale?: { payload?: Data }
}

const STEPS = 24

/** One judge helper's block for an assignment, in the variant the scenario asks for. */
async function writeBlock(f: F, d: Data, kind: Exclude<Judge, "never" | "late-stale">) {
  const n = Number(d.iteration)
  const path = String(d.record_in)
  await f.ctx.fs.mkdir(String(d.evidence))
  await f.ctx.fs.writeFile(
    join(String(d.evidence), `it${n}-runtime.txt`),
    "Command: app --version\nOutput: 1.0.0\nExit: 0\n",
  )
  const proof = `evidence/it${n}-runtime.txt`
  let block = iterationBlock(
    n,
    kind === "pass" || kind === "environment",
    false,
    `it${n}-runtime.txt`,
  )
    .replaceAll("all steps as expected", `all steps as expected — \`${proof}\``)
    .replaceAll("observed on the built binary", `observed on the built binary — \`${proof}\``)
    .replaceAll("unknown flag exits 1", `unknown flag exits 1 — \`${proof}\``)
    .replace(`### Iteration ${n}`, `### Iteration ${n}\n\n**Assignment:** ${String(d.assignment)}`)
  if (kind === "environment")
    block = block
      .replace(
        /- \[PASS\] done 1: [^\n]+/,
        `- [FAIL] done 1: environment: staging is down — \`${proof}\``,
      )
      .replace("**Result:** pass", "**Result:** fail")
  await f.ctx.fs.writeFile(
    path,
    appendToSection(await f.ctx.fs.readFile(path), "Verification", block),
  )
}

async function finish(f: F, d: Data) {
  const helpers = (d.helpers ?? (d.helper ? [d.helper] : [])) as { id?: string }[]
  for (const helper of helpers) if (helper.id) await reportProgress(f.ctx, helper.id, "done")
}

type Reply = Result<Data>

/** Run one command as the agent types it: Verify's verbs, its brief, or the read-only compass. */
async function run(ctx: Ctx, command: string): Promise<Reply> {
  const verb = command.match(/^qualitylayer verify (judge|recheck|fix|keep-red)\b/)?.[1]
  if (verb !== undefined)
    return verifyVerbCmd(ctx, verb as "judge" | "recheck" | "fix" | "keep-red") as Promise<Reply>
  if (command === "qualitylayer next") {
    const read = await compass(ctx)
    return read.ok ? ok(read.data as unknown as Data) : read
  }
  return brief(ctx, "verify") as Promise<Reply>
}

/** Follow every reply the way a naive agent does, and say how the walk ended. */
async function walk(scenario: Scenario) {
  const f = await verifyFixture(undefined, { checks: false })
  await scenario.setup?.(f)
  const runs = { judge: 0, check: 0, approvals: 0, held: 0 }
  const seen = new Map<string, number>()
  const trace: string[] = []
  // The agent starts Verify with its brief, then runs what each reply names.
  let command = "qualitylayer brief verify"
  let reviewed = false
  let asked = false
  let changed = false
  let end: "shipped" | "question" | "budget" | "circling" | "error" = "budget"
  const ctxOf = () => scenario.nextCtx?.(f) ?? f.ctx
  for (let step = 0; step < STEPS; step++) {
    const reply = await run(ctxOf(), command)
    const task = await f.reload()
    const stage = task.stage
    const mode = await readVerifyMode(f.ctx, task)
    if (!reply.ok) {
      // A refusal names the move that settles it; the naive agent takes the first one.
      const [first] = missingOf(reply.error)
      const signature = JSON.stringify({ stage, mode, command, refused: reply.error.message })
      trace.push(signature)
      seen.set(signature, (seen.get(signature) ?? 0) + 1)
      if ((seen.get(signature) ?? 0) >= 3) {
        end = "circling"
        break
      }
      if (first === undefined) {
        trace.push(`ERR ${reply.error.code}: ${reply.error.message.slice(0, 100)}`)
        end = "error"
        break
      }
      if (first.move === "qualitylayer wait --for answer") {
        end = "question"
        break
      }
      command = first.move
      continue
    }
    const d = reply.data
    const signature = JSON.stringify({
      stage,
      mode,
      phase: d.phase,
      command: d.command,
      then_do: d.then_do,
      iteration: d.iteration,
      assignment: typeof d.assignment === "string",
      errors: (d.errors as { rule: string }[] | undefined)?.map((e) => e.rule),
      exit: (d.exit as { reason?: string } | undefined)?.reason,
      message: d.message,
    })
    trace.push(signature)
    seen.set(signature, (seen.get(signature) ?? 0) + 1)
    if ((seen.get(signature) ?? 0) >= 3) {
      end = "circling"
      break
    }
    const thenDo = String(d.then_do ?? "")
    if (
      d.exit !== undefined &&
      d.answer !== undefined &&
      thenDo.startsWith("qualitylayer verify")
    ) {
      command = thenDo
      continue
    }
    if (d.done === true || stage === "shipped") {
      end = "shipped"
      break
    }
    if (d.exit !== undefined) {
      const moved = (await scenario.afterExit?.(f, d)) ?? false
      if (!moved) {
        end = "question"
        break
      }
      command = "qualitylayer brief verify"
      continue
    }
    if (typeof d.assignment === "string" && typeof d.record_in === "string") {
      runs.judge++
      const kind = scenario.judge?.(runs.judge) ?? "pass"
      if (kind === "late-stale") {
        await writeBlock(f, d, "pass")
        // Read when the judge writes: the stale assignment is made by `setup`, before the walk.
        const late = scenario.stale?.payload
        if (late !== undefined) {
          await writeBlock(f, late, "pass")
          await finish(f, late)
        }
      } else if (kind !== "never") await writeBlock(f, d, kind)
      await finish(f, d)
      command = thenDo === "" ? "qualitylayer verify judge" : thenDo
      continue
    }
    // Sent back and untouched: the page is not the person's again until the request is answered.
    const answer =
      /sent the review back[\s\S]*?\n- ([^\s:]+)[^\n]*\n[\s\S]*comments resolve <id> --answer/.exec(
        String(d.instructions ?? ""),
      )?.[1]
    if (answer !== undefined && runs.held === 0) {
      runs.held++
      expect(mode).not.toBe("yours")
      expect(await openGate(f.ctx, task)).toBeNull()
      await resolveComments(f.ctx, task, [answer], "The output is right: the Plan asks for it")
      command = "qualitylayer verify judge"
      continue
    }
    if (d.command === "qualitylayer check all" || d.command === "qualitylayer verify --json") {
      runs.check++
      await runCheck(
        f.ctx,
        f.task,
        { kind: "all" },
        scenario.check?.(runs.check, f) ?? (async () => ({ exit: 0, ms: 5, output: "ok\n" })),
      )
      command = thenDo === "" ? "qualitylayer brief verify" : thenDo
      continue
    }
    if (d.mode === "fixing") {
      f.commitCode()
      command = thenDo === "" ? "qualitylayer verify recheck" : thenDo
      continue
    }
    if (d.phase === "final") {
      if (!reviewed) {
        await writeAgentReview(f)
        reviewed = true
      }
      const opened = await open(f.ctx, task, "final")
      if (!opened.ok) {
        trace.push(`ERR open: ${opened.error.message.slice(0, 100)}`)
        command = "qualitylayer next"
        continue
      }
      if (scenario.feedback === true && !changed) {
        changed = true
        await record(f.ctx, task, "changes", { remark: "Correct the output" })
        await wait(f.ctx, task)
        if (scenario.untouched !== undefined) {
          command = scenario.untouched
          continue
        }
        f.commitCode()
        await resolveComments(f.ctx, task, ["all"])
        command = "qualitylayer verify recheck"
        continue
      }
      runs.approvals++
      const approved = await record(f.ctx, task, "approved")
      if (approved.ok) {
        await wait(f.ctx, task)
        end = (await f.reload()).stage === "shipped" ? "shipped" : "error"
        break
      }
      trace.push(`REFUSED ${approved.error.message.slice(0, 100)}`)
      command = "qualitylayer next"
      continue
    }
    asked = asked || d.question !== undefined
    // The compass names its moves; the naive agent takes the first.
    const moves = d.moves as { command: string }[] | undefined
    command =
      thenDo !== ""
        ? thenDo
        : moves?.[0]?.command === undefined
          ? "qualitylayer brief verify"
          : moves[0].command
    if (command === "qualitylayer wait --for answer") {
      end = "question"
      break
    }
  }
  return { f, end, trace, runs, asked }
}

const green: CommandRunner = async () => ({ exit: 0, ms: 5, output: "ok\n" })
/** What a run prints when one old test fails: its name is in the base run too. */
const OLD_RED = "(fail) an old test [0.10ms]\n\n 0 pass\n 1 fail\n"

function expectWalk(result: Awaited<ReturnType<typeof walk>>, ends: Scenario["ends"]) {
  expect(result.end, `the walk ended as ${result.end}:\n${result.trace.join("\n")}`).toBe(ends)
}

describe("Verify: no reply comes back unchanged, every walk ends", () => {
  test("the plain path reaches the person's approval", async () => {
    expectWalk(await walk({ ends: "shipped" }), "shipped")
  })

  test("a failed round, its fix and the final check reach the approval", async () => {
    expectWalk(
      await walk({ ends: "shipped", judge: (n) => (n === 1 ? "fail" : "pass") }),
      "shipped",
    )
  })

  test("code committed after the checks ran: the checks run again and the walk goes on", async () => {
    expectWalk(
      await walk({
        ends: "shipped",
        setup: async (f) => {
          await f.recordChecks()
          f.commitCode()
        },
      }),
      "shipped",
    )
  })

  test("four genuine failed judgements can turn green without a count-triggered exit", async () => {
    expectWalk(await walk({ ends: "shipped", judge: (n) => (n < 5 ? "fail" : "pass") }), "shipped")
  })

  test("a blocked environment ends at the person's question, once", async () => {
    expectWalk(await walk({ ends: "question", judge: () => "environment" }), "question")
  })

  test("a judge that never records: the next judge is assigned and the walk goes on", async () => {
    expectWalk(
      await walk({ ends: "shipped", judge: (n) => (n === 1 ? "never" : "pass") }),
      "shipped",
    )
  })

  test("the person asks for a change at the final gate: it is fixed, rechecked and approved", async () => {
    expectWalk(await walk({ ends: "shipped", feedback: true }), "shipped")
  })

  for (const untouched of [
    "qualitylayer verify judge",
    "qualitylayer verify recheck",
    "qualitylayer brief verify",
  ])
    test(`a request nobody took up holds the review through \`${untouched}\`, until it is answered`, async () => {
      const walked = await walk({ ends: "shipped", feedback: true, untouched })
      expectWalk(walked, "shipped")
      expect(walked.runs).toMatchObject({ held: 1, approvals: 1 })
    })

  // verify-stuckness.test.ts has the root cause of each of the following walks.

  test("a project check that is red on the base too: the review keeps it and the person can approve", async () => {
    expectWalk(
      await walk({
        ends: "shipped",
        setup: async (f) => {
          await f.recordChecks(1, OLD_RED)
          // The agent's one move for a check it believes was red before the task: the base run.
          await runBaseCheck(f.ctx, f.task, {
            runner: async () => ({ exit: 1, ms: 5, output: OLD_RED }),
            checkout: async () => ok({ dir: "/base", remove: async () => {} }),
          })
        },
        check: () => async () => ({ exit: 1, ms: 5, output: OLD_RED }),
      }),
      "shipped",
    )
  })

  // A required line skipped with a reason is review evidence: the final gate and the open items
  // agree that it leaves no red check open, so the walk settles instead of going back and forth.
  test("a required line skipped with a reason: a red check does not circle between the checks and the review", async () => {
    expectWalk(
      await walk({
        ends: "shipped",
        setup: async (f) => {
          await f.recordChecks(1, OLD_RED)
          const task = await f.reload()
          await f.ctx.fs.mkdir(task.runtimeDir)
          await f.ctx.fs.writeFile(
            join(task.runtimeDir, "required-lines.json"),
            JSON.stringify({
              lines: [{ step: "verify", n: 1, run: "bun test" }],
              records: { "verify 1": { state: "skipped", note: "any reason" } },
            }),
          )
        },
        check: () => async () => ({ exit: 1, ms: 5, output: OLD_RED }),
      }),
      "shipped",
    )
  })

  // Lint, type and build checks name no test, so the base run cannot match them: the person is asked
  // at once, without fix rounds, and their Keep takes the walk to the approval.
  test("a check the base run cannot match: the person is asked at once and their Keep ends at the approval", async () => {
    const lint = "src/a.ts:3:1 lint/style/noVar\n"
    const result = await walk({
      ends: "shipped",
      setup: async (f) => {
        await f.recordChecks(1, lint)
        await runBaseCheck(f.ctx, f.task, {
          runner: async () => ({ exit: 1, ms: 5, output: lint }),
          checkout: async () => ok({ dir: "/base", remove: async () => {} }),
        })
      },
      check: () => async () => ({ exit: 1, ms: 5, output: lint }),
      afterExit: async (f, exit) => {
        if ((exit.exit as { reason?: string }).reason !== "red_base") return false
        const task = await f.reload()
        await appendEvent(f.ctx, task, { event: "gate_approved", from: "plan" })
        await f.clock.sleep(1000)
        await askQuestion(f.ctx, task, { ...(exit.question as Data), recommended: 1 })
        await answerQuestion(f.ctx, task, EXIT_KEEP, { via: "app" })
        return true
      },
    })
    expectWalk(result, "shipped")
    expect(result.trace.join("\n")).not.toContain("implement")
  })

  test("a stale judge writes its record after the current judge's", async () => {
    let stale: Data | undefined
    expectWalk(
      await walk({
        ends: "shipped",
        setup: async (f) => {
          await f.recordChecks()
          const first = await verifyVerbCmd(f.ctx, "judge")
          if (first.ok) stale = first.data
        },
        judge: () => "late-stale",
        get stale() {
          return { payload: stale }
        },
      }),
      "shipped",
    )
  })

  test("a check that changes its own inputs while it runs", async () => {
    let touched = 0
    expectWalk(
      await walk({
        ends: "shipped",
        check: (_n, f) => async () => {
          f.fs.files.set("/repo/src/main.ts", `// touched ${++touched}\n`)
          return { exit: 0, ms: 5, output: "ok\n" }
        },
      }),
      "shipped",
    )
  })

  test("a session whose PATH differs from the one that ran the checks", async () => {
    expectWalk(
      await walk({
        ends: "shipped",
        check: () => green,
        nextCtx: (f) =>
          ({
            ...f.ctx,
            env: {
              ...f.ctx.env,
              get: (name: string) =>
                name === "PATH" ? "/another/session/bin" : f.ctx.env.get(name),
            },
          }) as Ctx,
      }),
      "shipped",
    )
  })

  test("a timed-out final check that passes when rerun with the larger budget", async () => {
    expectWalk(
      await walk({
        ends: "shipped",
        judge: (n) => (n === 1 ? "fail" : "pass"),
        check: (n) =>
          n === 2 ? async () => ({ exit: null, ms: 5, output: "", timedOut: true }) : green,
        afterExit: async (f, exit) => {
          if ((exit.exit as { reason?: string }).reason !== "check_budget") return false
          await runCheck(f.ctx, f.task, { kind: "all" }, green)
          return true
        },
      }),
      "shipped",
    )
  })

  test("a need that is done while its exit question was already asked", async () => {
    let outline = ""
    expectWalk(
      await walk({
        ends: "shipped",
        setup: async (f) => {
          const task = await f.reload()
          outline = cardsPath(task.dir)
          await f.ctx.fs.writeFile(
            outline,
            (await f.ctx.fs.readFile(outline)).replace(/- \[x\] T2\b/, "- [ ] T2"),
          )
          await recordNeed(f.ctx, task, {
            for: "T2",
            kind: "account",
            words: "A private test account. Only its owner can create it.",
          })
        },
        afterExit: async (f, exit) => {
          if ((exit.exit as { reason?: string }).reason !== "person_needed") return false
          const task = await f.reload()
          await askQuestion(f.ctx, task, { ...(exit.question as Data), recommended: 1 })
          await markResolved(f.ctx, task, "T2")
          await f.ctx.fs.writeFile(
            outline,
            (await f.ctx.fs.readFile(outline)).replace("- [ ] T2", "- [x] T2"),
          )
          return true
        },
      }),
      "shipped",
    )
  })
})
