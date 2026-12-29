import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { questionCmd } from "../../src/cli/commands/question.ts"
import { maybeFastPassSmallTask } from "../../src/cli/commands/verify-small-task.ts"
import { proofOf } from "../../src/core/acceptance.ts"
import { readAttestations } from "../../src/core/attestations.ts"
import { type CheckRecord, readCheckRecords } from "../../src/core/checks.ts"
import { parseDoc } from "../../src/core/docs/frontmatter.ts"
import { NAMES } from "../../src/core/docs/names.ts"
import { readBaseline } from "../../src/core/gate/baseline.ts"
import { putItemAnswer, readComments, takeImmediate } from "../../src/core/gate/comments.ts"
import {
  applyGatePick,
  ensureFinalReview,
  type GateFile,
  ONE_GATE,
  open,
  pendingDecision,
  readGate,
  record,
  settle,
  wait,
} from "../../src/core/gate/gate.ts"
import { approvalCurrent, gateRevision, reviewTargets } from "../../src/core/gate/revision.ts"
import { buildBase } from "../../src/core/git/base.ts"
import { recordEdits } from "../../src/core/git/session-edits.ts"
import { readRefusal } from "../../src/core/live/read.ts"
import { recordCall } from "../../src/core/live/record.ts"
import { implementStop } from "../../src/core/next/implement.ts"
import { runStep } from "../../src/core/next/steps.ts"
import { verifyVerbCmd } from "../../src/core/next.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { planReviewDigest } from "../../src/core/review/plan-input.ts"
import { ensureDraftDescription } from "../../src/core/ship/closing-record.ts"
import { projectChecks } from "../../src/core/stop/facts-checks.ts"
import { bindSession } from "../../src/core/task/binding.ts"
import { TERMINAL_YOUR_TURN } from "../../src/core/task/chat-questions.ts"
import { placeQuestion } from "../../src/core/task/place.ts"
import { recordPrompt } from "../../src/core/task/prompts.ts"
import { openQuestion, showQuestion } from "../../src/core/task/question.ts"
import {
  answerBatch,
  askBatch,
  pollBatch,
  readBatch,
  replyBatch,
} from "../../src/core/task/question-batch.ts"
import {
  appendEvent,
  createTask,
  patchReadme,
  readmePath,
  type Task,
} from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { taskSummary } from "../../src/server/api.ts"
import { writeCardsIn } from "../helpers/cardFiles.ts"
import { iterationBlock } from "../helpers/fixtures.ts"
import { memCtx } from "../helpers/memCtx.ts"
import {
  keepRequest,
  replaceBody,
  TASK_CARDS,
  TASK_PLAN,
  TASK_PLAN_AGENTS,
} from "../helpers/taskDocs.ts"
import { verifyFixture, writeAgentVerify } from "../helpers/verifyFixture.ts"

const DOC = "01-plan.md"

const PLAN = TASK_PLAN

/** The Plan written with `text` as its body: its frontmatter is the task's identity and stays. */
async function writePlan(mem: ReturnType<typeof memCtx>, task: Task, text: string) {
  const path = join(task.dir, DOC)
  await mem.ctx.fs.writeFile(path, replaceBody(await mem.ctx.fs.readFile(path), text))
}

/** A task at the Plan with the Plan and its agents' file valid on disk. */
async function planTask(
  mem = memCtx(),
  answers?: Task["answers"],
): Promise<{ mem: ReturnType<typeof memCtx>; task: Task }> {
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("repo resolution failed")
  const task = await createTask(mem.ctx, repo.data, "add a --version flag", { answers })
  await writePlan(mem, task, PLAN)
  const agents = join(task.dir, "agents/01-plan.md")
  await mem.ctx.fs.writeFile(
    agents,
    keepRequest(await mem.ctx.fs.readFile(agents), TASK_PLAN_AGENTS),
  )
  // references-resolve checks that cited paths exist in the repository.
  await mem.ctx.fs.writeFile(join(mem.repoRoot, "src", "main.ts"), "// fixture\n")
  await mem.ctx.fs.writeFile(join(mem.repoRoot, "scripts", "build.ts"), "// fixture\n")
  return { mem, task }
}

async function readGateFile(mem: ReturnType<typeof memCtx>, task: Task): Promise<GateFile> {
  return JSON.parse(await mem.ctx.fs.readFile(join(task.runtimeDir, "gate.json"))) as GateFile
}

describe("the one gate before any code", () => {
  test.each([undefined, null, {}, "api-request-blob", "assistant", "system", "message"])(
    "a non-user native row cannot approve the Plan: %j",
    async (type) => {
      const session = "canonical-user-session"
      const { mem, task } = await planTask(
        memCtx({ env: { HOME: "/home/test", CLAUDE_CODE_SESSION_ID: session } }),
      )
      await bindSession(mem.ctx, task)
      expect((await open(mem.ctx, task, DOC)).ok).toBe(true)
      const path = `/home/test/.claude/projects/-repo/${session}.jsonl`
      const row = {
        type,
        sessionId: session,
        timestamp: mem.clock.now() + 1,
        message: { role: "user", content: "Approve Plan" },
      }
      await mem.fs.writeFile(path, `${JSON.stringify(row)}\n`)
      expect((await gateCmd(mem.ctx, ["decide", "approve", "--asked", "Approve Plan"])).ok).toBe(
        false,
      )
      expect((await readGateFile(mem, task)).decision).toBe("pending")
      await mem.fs.writeFile(path, `${JSON.stringify({ ...row, type: "user" })}\n`)
      expect((await gateCmd(mem.ctx, ["decide", "approve", "--asked", "Approve Plan"])).ok).toBe(
        true,
      )
      expect((await readGateFile(mem, task)).decision).toBe("approved")
    },
  )

  test("the Plan gate and the build choice follow the approval side, not the questions' side", async () => {
    const inAgent = await planTask(memCtx(), "app")
    await patchReadme(inAgent.mem.ctx, inAgent.task, { approvals: "terminal" })
    const agentSide = { ...inAgent.task, approvals: "terminal" as const }
    const asked = await open(inAgent.mem.ctx, agentSide, DOC)
    expect(asked.ok ? "ok" : JSON.stringify(asked.error)).toBe("ok")
    if (asked.ok) {
      expect(asked.data.chat_review.map((q) => q.question)).toEqual(["Approve the Plan?"])
      expect(JSON.stringify(asked.data)).toContain(TERMINAL_YOUR_TURN)
      // The person sees the Plan's summary in the agent: the reply names the file to read.
      expect(asked.data.your_turn).toContain(`qualitylayer read ${NAMES.plan} --lead`)
    }
    // Both approval sides now start implementation immediately via `build start` without a second build-route picker.
    expect((await implementStop(inAgent.mem.ctx, agentSide)).next).toBe(
      `qualitylayer build start --task ${agentSide.slug}`,
    )
    const inApp = await planTask(memCtx(), "terminal")
    await patchReadme(inApp.mem.ctx, inApp.task, { approvals: "app" })
    const appSide = { ...inApp.task, approvals: "app" as const }
    const handed = await open(inApp.mem.ctx, appSide, DOC)
    expect(handed.ok ? "ok" : JSON.stringify(handed.error)).toBe("ok")
    if (handed.ok) {
      expect(handed.data.chat_review).toEqual([])
      expect(JSON.stringify(handed.data)).not.toContain(TERMINAL_YOUR_TURN)
    }
    expect((await implementStop(inApp.mem.ctx, appSide)).next).toBe(
      `qualitylayer build start --task ${appSide.slug}`,
    )
  })

  test("in the agent, an open Your call is asked before the Plan approval and recorded on its item", async () => {
    const { mem, task } = await planTask(memCtx(), "terminal")
    await writePlan(
      mem,
      task,
      `${PLAN}\n${[
        "## Engineering decisions",
        "",
        "### The version comes from the package file",
        "",
        "The flag reads the version from package.json at build time.",
        "",
        "late: true",
        "",
        "**A:** Read package.json at build time.",
        "**B:** Hard-code the version string.",
        "**Recommended:** A",
        "",
        "<!-- ql:decide d1 -->",
        "<!-- /ql:decide -->",
      ].join("\n")}\n`,
    )
    const opened = await open(mem.ctx, task, DOC)
    expect(opened.ok ? "ok" : JSON.stringify(opened.error)).toBe("ok")
    if (!opened.ok) return
    const [call, approval] = opened.data.chat_review
    expect(call?.item).toBe("plan:decision:d1")
    expect(call?.choices.map((c) => c.label)).toEqual([
      "A: Read package.json at build time.",
      "B: Hard-code the version string.",
    ])
    expect(approval?.question).toBe("Approve the Plan?")
    expect((await record(mem.ctx, task, "approved", { by: "chat" })).ok).toBe(false)
    const gate = await readGateFile(mem, task)
    expect(
      await applyGatePick(mem.ctx, task, gate, {
        item: "plan:decision:d1",
        pick: "A: Read package.json at build time. (Recommended)",
        by: "chat",
      }),
    ).toEqual({ ok: true, data: "recorded" })
    expect((await record(mem.ctx, task, "approved", { by: "chat" })).ok).toBe(true)
  })

  test("a new Plan revision refuses an approval of the earlier one, typed or pressed", async () => {
    const { mem, task } = await planTask(
      memCtx({ env: { HOME: "/home/test", CLAUDE_CODE_SESSION_ID: "revision-session" } }),
    )
    await bindSession(mem.ctx, task)
    const first = await open(mem.ctx, task, DOC)
    if (!first.ok) throw new Error("initial gate missing")
    await mem.fs.writeFile(
      "/home/test/.claude/projects/-repo/revision-session.jsonl",
      JSON.stringify({
        type: "user",
        sessionId: "revision-session",
        timestamp: mem.clock.now() + 1,
        message: { role: "user", content: "Approve Plan" },
      }),
    )
    await recordPrompt(mem.ctx, { session: "revision-session", prompt: "Approve Plan" })
    mem.clock.set(mem.clock.now() + 5000)
    await writePlan(mem, task, PLAN.replaceAll("--version", "--release"))
    const reopened = await open(mem.ctx, task, DOC)
    expect(reopened.ok).toBe(true)
    if (!reopened.ok) return
    expect(reopened.data.gateId).not.toBe(first.data.gateId)
    expect((await gateCmd(mem.ctx, ["decide", "approve", "--asked", "Approve Plan"])).ok).toBe(
      false,
    )
    // Nor does an Approve pressed on a page that still shows the earlier one.
    const late = { by: "cockpit", gateId: first.data.gateId } as const
    expect(await record(mem.ctx, task, "approved", late)).toMatchObject({
      ok: false,
      error: { code: "no_gate" },
    })
    expect((await readGateFile(mem, task)).decision).toBe("pending")
  })

  test("any words of the person approve what waits, whole or in part; only whose words they are is checked", async () => {
    const reported =
      "I think that we can then start actually building it. So please go ahead and build and test the solution as part of qualitylayer"
    const chat = async () => {
      const { mem, task } = await planTask(
        memCtx({ env: { HOME: "/home/test", CLAUDE_CODE_SESSION_ID: "words-session" } }),
      )
      await bindSession(mem.ctx, task)
      mem.ctx.fs.readRange = async (file, from, length = 0) =>
        Buffer.from(await mem.fs.readFile(file))
          .subarray(from, from + length)
          .toString()
      const said = async (content: string, resultsAfter = 0) => {
        mem.clock.set(mem.clock.now() + 5000)
        const file = "/home/test/.claude/projects/-repo/words-session.jsonl"
        const row = { type: "user", sessionId: "words-session", timestamp: mem.clock.now() }
        const work = [{ type: "tool_result", content: "x".repeat(1024 * 1024) }]
        const rows = Array.from({ length: resultsAfter }, (_, at) => ({
          ...row,
          timestamp: new Date(row.timestamp + at + 1).toISOString(),
          message: { role: "user", content: work },
        }))
        const typed = { ...row, message: { role: "user", content } }
        await mem.fs.writeFile(
          file,
          [typed, ...rows].map((each) => `${JSON.stringify(each)}\n`).join(""),
        )
        await recordPrompt(mem.ctx, { session: "words-session", prompt: content })
        mem.clock.set(mem.clock.now() + 5000)
      }
      const approve = (words: string, ctx: Ctx = mem.ctx) =>
        gateCmd(ctx, ["decide", "approve", "--asked", words])
      return { mem, task, said, approve }
    }

    const { mem, task, said, approve } = await chat()
    const refused = async (words: string, why: string, ctx?: Ctx) => {
      const reply = await approve(words, ctx)
      expect([words, reply.ok ? "approved" : reply.error.message]).toEqual([
        words,
        expect.stringContaining(why),
      ])
      await recordCall(mem.ctx, "gate", ["decide", "approve"], reply, () => 42)
      expect((await readGateFile(mem, task)).decision).toBe("pending")
    }
    await said("Looks good, go ahead")
    expect((await open(mem.ctx, task, DOC)).ok).toBe(true)
    // Typed before the Plan was there to approve, made up, or somebody else's in the same message.
    await refused("Looks good, go ahead", "ask them once")
    await said(
      'What does he mean?\n> Looks good, build it\n<pasted_content origin="web">ship it</pasted_content>',
    )
    for (const words of ["Go ahead and build it", "Looks good, build it", "ship it"])
      await refused(words, "ask them once")
    // A helper reads what its lead wrote, not the person.
    await said("Go ahead")
    const above = [1, 2].map((pid) => ({ pid, agent: "claude-code" as const }))
    await refused(
      "Go ahead",
      "helper",
      Object.assign({ ...mem.ctx }, { processesAbove: () => above }),
    )
    // The App shows none of this as a refusal the agent has to fix.
    expect(await mem.fs.exists(join(task.runtimeDir, "live", "cli.json"))).toBe(true)
    expect(await readRefusal(mem.ctx, task)).toBeNull()

    for (const [message, quote, resultsAfter] of [
      [reported, reported],
      // Hours of work may stand between the words and the command that quotes them.
      [reported, reported, 9],
      [reported, "So please go ahead and build and test the solution as part of QualityLayer."],
      ['<pasted_content id="1">\nPasst so, leg los!\n</pasted_content>', "passt so leg los"],
      ["没问题，开始吧。", "开始吧"],
      ["👍", "👍"],
    ] as const) {
      const fresh = await chat()
      expect((await open(fresh.mem.ctx, fresh.task, DOC)).ok).toBe(true)
      // The set-up question, where to answer from now on, never holds an approval.
      expect((await showQuestion(fresh.mem.ctx, fresh.task, placeQuestion("codex"))).ok).toBe(true)
      await fresh.said(message, resultsAfter)
      expect([quote, (await fresh.approve(quote)).ok]).toEqual([quote, true])
      // The whole message stays with the approval it gave.
      expect(await readGateFile(fresh.mem, fresh.task)).toMatchObject({
        decision: "approved",
        asked: message,
      })
      expect(await openQuestion(fresh.mem.ctx, fresh.task)).toBeNull()
    }

    // The agent's own question dialog, as Claude Code records it: only what the person typed into it counts.
    const [label, typed] = ["Go ahead and build it", "Passt, aber erst morgen bauen"]
    const questions = [{ question: "Approve the Plan?", options: [{ label }], multiSelect: false }]
    const answers = { "Approve the Plan?": typed }
    const waiting = async () => {
      const fresh = await chat()
      const shown = fresh.mem.clock.now()
      fresh.mem.clock.set(shown + 5000)
      expect((await open(fresh.mem.ctx, fresh.task, DOC)).ok).toBe(true)
      fresh.mem.clock.set(shown + 8000)
      return { ...fresh, shown }
    }
    const inDialog = async (
      { mem: { fs }, task: at, shown }: Awaited<ReturnType<typeof waiting>>,
      {
        input = { questions } as object,
        result = {},
        row = {},
        block = {},
        earlier = false,
        taken = false,
      } = {},
    ) => {
      const base = { sessionId: "words-session" }
      const use = { type: "tool_use", id: "ask", name: "AskUserQuestion", input }
      const rows = [
        {
          ...{ ...base, type: "assistant", timestamp: earlier ? shown : shown + 6000 },
          message: { role: "assistant", content: [use] },
        },
        {
          ...{ ...base, type: "user", timestamp: shown + 7000 },
          permissionDecision: { decision: "accept", source: "user_temporary" },
          toolUseResult: { questions, answers, annotations: {}, ...result },
          message: {
            role: "user",
            content: [{ type: "tool_result", tool_use_id: "ask", content: "", ...block }],
          },
          ...row,
        },
      ]
      const text = rows.map((each) => `${JSON.stringify(each)}\n`).join("")
      await fs.writeFile("/home/test/.claude/projects/-repo/words-session.jsonl", text)
      const call = { agent: "claude-code", session: "words-session", callId: "ask" }
      const members = [{ id: "d1", question: "Approve the Plan?" }]
      if (taken)
        await fs.writeFile(
          join(at.runtimeDir, "picked-calls.json"),
          JSON.stringify({ version: 1, calls: [{ ...call, recordedAt: shown + 6000, members }] }),
        )
    }
    const by = (source: string) => ({ row: { permissionDecision: { decision: "accept", source } } })
    const standing = await waiting()
    for (const [why, quote, dialog] of [
      ["a choice the agent wrote", label, { result: { answers: { "Approve the Plan?": label } } }],
      ["the agent's question", "Approve the Plan", {}],
      ["a hook's answer", typed, by("hook")],
      ["a host's answer", typed, by("config")],
      ["a record that does not say who answered", typed, { row: { permissionDecision: null } }],
      ["a dialog that ran out of time", typed, { result: { afkTimeoutMs: 60_000 } }],
      ["a dismissed dialog", typed, { block: { is_error: true } }],
      ["an answer in the agent's own call", typed, { input: { questions, answers } }],
      ["another question than it asked", typed, { result: { questions: [] } }],
      ["a helper's dialog", typed, { row: { isSidechain: true } }],
      ["a question asked before the Plan was there", typed, { earlier: true }],
      ["the answer to another question", typed, { taken: true }],
    ] as const) {
      await inDialog(standing, dialog)
      expect([why, (await standing.approve(quote)).ok]).toEqual([why, false])
      expect((await readGateFile(standing.mem, standing.task)).decision).toBe("pending")
    }
    const [yes, no] = [await waiting(), await waiting()]
    await inDialog(yes)
    expect((await yes.approve("Passt")).ok).toBe(true)
    await inDialog(no)
    const changes = ["decide", "changes", "Build it tomorrow", "--asked", typed]
    expect((await gateCmd(no.mem.ctx, changes)).ok).toBe(true)
    expect((await readGateFile(no.mem, no.task)).decision).toBe("changes")

    // A click decides by the label alone, however the agent words the question, and only where the
    // dialog offers QualityLayer's own choices for this stop, all of them and no others.
    const pick = "Approve Plan (Recommended)"
    const own = [pick, "Give feedback", "Show the Plan", "Tell me more"]
    const [reworded, exact] = ["Passt der Plan so?", "Approve the Plan?"]
    const click = (question: string, labels: string[], more: object = {}) => {
      const options = labels.map((each) => ({ label: each, description: "" }))
      const asked = [{ question, options, multiSelect: false }]
      return {
        input: { questions: asked },
        result: { questions: asked, answers: { [question]: pick }, ...more },
      }
    }
    const [only] = click(reworded, own).input.questions
    const two = [only, { ...only, question: "And the name?" }]
    const clicked = await waiting()
    for (const [why, dialog] of [
      ["a renamed choice", click(reworded, own.with(1, "Say what is wrong"))],
      ["a missing choice", click(reworded, own.toSpliced(2, 1))],
      ["one more choice", click(reworded, [...own, "Approve and push"])],
      ["a missing choice under the exact question", click(exact, own.toSpliced(2, 1))],
      [
        "a second question",
        { input: { questions: two }, result: { questions: two, answers: { [reworded]: pick } } },
      ],
      ["an older stop's dialog", { ...click(reworded, own), earlier: true }],
      ["a dialog that ran out of time", click(reworded, own, { afkTimeoutMs: 60_000 })],
      ["the exact question out of time", click(exact, own, { afkTimeoutMs: 60_000 })],
      ["a hook's click", { ...click(reworded, own), ...by("hook") }],
    ] as const) {
      await inDialog(clicked, dialog)
      expect([why, (await clicked.approve(pick)).ok]).toEqual([why, false])
      expect((await readGateFile(clicked.mem, clicked.task)).decision).toBe("pending")
    }
    await inDialog(clicked, click(reworded, own))
    expect((await clicked.approve(pick)).ok).toBe(true)
    expect((await readGateFile(clicked.mem, clicked.task)).decision).toBe("approved")
  })

  test("a plain human agreement is preserved and handled without blocking the reopened Plan", async () => {
    const { mem, task } = await planTask()
    const item = {
      id: "plan:decision:1",
      step: "plan" as const,
      family: "decide" as const,
      kind: "decision" as const,
      kindLabel: "Engineering decision",
      what: "Use the existing version flag",
      blocking: true,
      state: "open" as const,
      digest: "fixture-digest",
      answers: { options: ["agree" as const, "change" as const] },
    }
    const agreement = await putItemAnswer(mem.ctx, task, item, {
      kind: "agree",
      at: mem.clock.now(),
    })
    await takeImmediate(mem.ctx, task)
    expect((await open(mem.ctx, task, DOC)).ok).toBe(true)
    expect(await readComments(mem.ctx, task)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: agreement?.id, kind: "agree", answer: "Kept as agreed." }),
      ]),
    )
    const correction = await putItemAnswer(mem.ctx, task, item, {
      kind: "agree",
      note: "Agree, but change the success message.",
      at: mem.clock.now(),
    })
    await takeImmediate(mem.ctx, task)
    expect((await open(mem.ctx, task, DOC)).ok).toBe(false)
    expect(
      (await readComments(mem.ctx, task)).find((comment) => comment.id === correction?.id)?.answer,
    ).toBeUndefined()
  })
  test("a change note written into an artifact the approved Plan binds names the amendment at once", async () => {
    const { mem, task } = await planTask(memCtx(), "app")
    await writePlan(
      mem,
      task,
      PLAN.replace(
        "## Approach",
        "## Interface\n\n```artifact\nartifacts/screen.html\n```\n\n## Approach",
      ),
    )
    const page = (title: string) =>
      `<!doctype html><html><head><title>${title}</title></head><body><p>Artifact</p></body></html>`
    await mem.ctx.fs.writeFile(join(task.dir, "artifacts/screen.html"), page("Screen"))
    await mem.ctx.fs.writeFile(join(task.dir, "artifacts/aside.html"), page("Aside"))
    const asTask: Ctx = {
      ...mem.ctx,
      env: {
        get: (name) => (name === "QUALITYLAYER_TASK" ? task.slug : mem.ctx.env.get(name)),
        cwd: mem.ctx.env.cwd,
      },
    }
    const show = async (name: string, note: string) => {
      const shown = await artifactCmd(asTask, ["show", name, "--changed", note])
      if (!shown.ok) throw new Error(shown.error.message)
      return shown.data as { message: string; then_do?: string }
    }
    const amend = 'qualitylayer plan amend --by agent --note "<what changed and why>"'
    // Before any approval the note changes nothing anyone approved: the reply is as it was.
    const before = await show("screen", "First draft")
    expect(before.then_do).toBeUndefined()
    expect(before.message).not.toContain("plan amend")
    expect((await open(mem.ctx, task, DOC)).ok).toBe(true)
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
    expect((await settle(mem.ctx, task, await readGateFile(mem, task))).ok).toBe(true)
    expect(await approvalCurrent(mem.ctx, task, DOC)).toBe(true)
    // An artifact the Plan does not show leaves the approval bound and the reply as it was.
    const aside = await show("aside", "Moved the note")
    expect(aside.then_do).toBeUndefined()
    expect(aside.message).not.toContain("plan amend")
    // The note in the shown artifact changes what the approval covers: the reply says so now.
    const after = await show("screen", "New header")
    expect(await approvalCurrent(mem.ctx, task, DOC)).toBe(false)
    expect(after.then_do).toBe(amend)
    expect(after.message).toContain(
      "This note changed artifacts/screen.html, which the approved Plan binds: record it with the command in `then_do`",
    )
  })
  test("the final Plan approval covers criteria without inventing point agreements and expires after edits", async () => {
    const { mem, task } = await planTask(memCtx(), "app")
    const opened = await open(mem.ctx, task, DOC)
    expect(opened.ok).toBe(true)
    if (opened.ok) expect(opened.data.chat_review).toHaveLength(0)
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
    expect((await settle(mem.ctx, task, await readGateFile(mem, task))).ok).toBe(true)
    expect(await approvalCurrent(mem.ctx, task, DOC)).toBe(true)
    expect(await mem.ctx.fs.exists(join(task.runtimeDir, "point-confirmations.json"))).toBe(false)
    const text = await mem.ctx.fs.readFile(readmePath(task))
    await mem.ctx.fs.writeFile(
      readmePath(task),
      text.replace(
        "## Done means",
        "## Done means\n\n1. **A revised criterion.** Check its current words.",
      ),
    )
    expect(await approvalCurrent(mem.ctx, task, DOC)).toBe(false)
  })

  test("an unanswered Plan batch prevents approval without discarding its questions", async () => {
    const { mem, task } = await planTask()
    expect((await open(mem.ctx, task, DOC)).ok).toBe(true)
    const asked = await askBatch(mem.ctx, task, {
      id: "plan-choices",
      questions: [
        {
          id: "format",
          late: true,
          points: [1],
          question: "Which output?",
          choices: [{ label: "JSON" }, { label: "Text" }],
          recommended: 0,
        },
      ],
    })
    expect(asked.ok).toBe(true)
    const batch = await readBatch(mem.ctx, task)
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(false)
    expect(await readBatch(mem.ctx, task)).toEqual(batch)
    const refused = await record(mem.ctx, task, "approved", { by: "cockpit" })
    expect(!refused.ok && refused.error.message).toBe(
      "Answer the open Plan questions before approving.",
    )
    expect(
      (await answerBatch(mem.ctx, task, { batch: "plan-choices", id: "format", choice: 0 })).ok,
    ).toBe(true)
    await pollBatch(mem.ctx, task)
    expect((await replyBatch(mem.ctx, task, "format", "Kept JSON; the Plan stays")).ok).toBe(true)
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
  })

  test("a late answer keeps Approve locked until the planner replies to it, in the record and the App", async () => {
    const { mem, task } = await planTask()
    await mem.fs.writeFile(
      join(mem.ctx.home, "projects", task.repoId, "project.json"),
      JSON.stringify({ id: task.repoId, paths: [task.repoRoot], name: "fixture" }),
    )
    const locked = async () => {
      const summary = await taskSummary(mem.ctx, `${task.repoId}~${task.slug}`)
      if (!summary.ok) throw new Error(summary.error.message)
      return summary.data.gate?.locked
    }
    const sentAt = async () => {
      const summary = await taskSummary(mem.ctx, `${task.repoId}~${task.slug}`)
      return summary.ok ? summary.data.gate?.folding : "unread"
    }
    expect((await open(mem.ctx, task, DOC)).ok).toBe(true)
    expect(await locked()).toBeNull()
    const asked = await askBatch(mem.ctx, task, {
      id: "plan-late",
      questions: [
        {
          id: "switch",
          late: true,
          points: [1],
          question: "Where do you switch machines?",
          choices: [{ label: "Tabs" }, { label: "Sidebar" }],
          recommended: 0,
        },
      ],
    })
    expect(asked.ok).toBe(true)
    const number = (await readBatch(mem.ctx, task))?.questions[0]?.number
    const answered = await answerBatch(mem.ctx, task, {
      batch: "plan-late",
      id: "switch",
      choice: 1,
    })
    if (!answered.ok || !("answer" in answered.data)) throw new Error("no answer")
    const folding = `Approve waits until the planner has folded your answer to question ${number}.`
    // Answered, not yet folded: the App's Approve shows the lock and the record refuses it.
    expect(await locked()).toBe(folding)
    // The header's "answer sent HH:MM": when the person sent it.
    expect(await sentAt()).toBe(answered.data.answer.at)
    const refused = await record(mem.ctx, task, "approved", { by: "cockpit" })
    expect(refused.ok).toBe(false)
    if (!refused.ok)
      expect(refused.error).toMatchObject({ code: "review_pending", message: folding })
    // Picked up is not folded either.
    await pollBatch(mem.ctx, task)
    expect(await locked()).toBe(folding)
    expect((await record(mem.ctx, task, "approved", { by: "chat" })).ok).toBe(false)
    expect((await readGate(mem.ctx, task))?.decision).toBe("pending")
    // The planner's reply, also when nothing in the Plan changes, is its move: the lock is gone.
    expect(
      (
        await replyBatch(
          mem.ctx,
          task,
          "switch",
          "Nothing in the Plan changes",
          answered.data.answer.at,
        )
      ).ok,
    ).toBe(true)
    expect(await locked()).toBeNull()
    expect(await sentAt()).toBeUndefined()
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
  })

  test("a Plan changed after its review settled reads as reviewed before the last change (B27)", async () => {
    const { mem, task } = await planTask()
    await mem.fs.writeFile(
      join(mem.ctx.home, "projects", task.repoId, "project.json"),
      JSON.stringify({ id: task.repoId, paths: [task.repoRoot], name: "fixture" }),
    )
    const before = async () => {
      const summary = await taskSummary(mem.ctx, `${task.repoId}~${task.slug}`)
      if (!summary.ok) throw new Error(summary.error.message)
      return summary.data.gate?.reviewedBefore
    }
    // The other agent's Plan review ended; the planner folded it in and opens the gate.
    await mem.ctx.fs.mkdir(task.runtimeDir)
    await mem.ctx.fs.writeFile(
      join(task.runtimeDir, "review-plan.json"),
      JSON.stringify({
        point: "plan",
        by: "codex",
        name: "Codex",
        model: "gpt",
        state: "done",
        started: 1000,
        ended: 2000,
        planInput: await planReviewDigest(mem.ctx, task),
      }),
    )
    expect((await open(mem.ctx, task, DOC)).ok).toBe(true)
    const first = await readGateFile(mem, task)
    expect(first.reviewed).toEqual({ revision: first.revision as string, run: 1000 })
    expect(await before()).toBeUndefined()
    // Opened again unchanged: still the reviewed text.
    expect((await open(mem.ctx, task, DOC)).ok).toBe(true)
    expect(await before()).toBeUndefined()
    // The planner changes the Plan and opens the gate again: no reviewer read that change.
    await writePlan(mem, task, `${PLAN}\n`.replace("--version", "--version (short -v)"))
    expect((await open(mem.ctx, task, DOC)).ok).toBe(true)
    expect((await readGateFile(mem, task)).reviewed).toEqual(first.reviewed)
    expect(await before()).toBe(true)
  })

  test("while a late answer waits to be folded, gate open and the wait name the planner's reply", async () => {
    const { mem, task } = await planTask()
    const opened = await open(mem.ctx, task, DOC)
    if (!opened.ok) throw new Error(opened.error.message)
    expect(opened.data.then_do).toBe("qualitylayer next")
    await askBatch(mem.ctx, task, {
      id: "plan-late",
      questions: [
        {
          id: "switch",
          late: true,
          points: [1],
          question: "Where do you switch machines?",
          choices: [{ label: "Tabs" }, { label: "Sidebar" }],
          recommended: 0,
        },
      ],
    })
    const number = (await readBatch(mem.ctx, task))?.questions[0]?.number
    const answered = await answerBatch(mem.ctx, task, {
      batch: "plan-late",
      id: "switch",
      choice: 1,
    })
    if (!answered.ok || !("answer" in answered.data)) throw new Error("no answer")
    const at = answered.data.answer.at
    const asTask: Ctx = {
      ...mem.ctx,
      env: {
        get: (name) => (name === "QUALITYLAYER_TASK" ? task.slug : mem.ctx.env.get(name)),
        cwd: mem.ctx.env.cwd,
      },
    }
    // Runs a reply's `then_do` as the agent would, its placeholder filled in; a refusal fails the test.
    const run = async (thenDo: unknown) => {
      for (const command of String(thenDo).split("; ")) {
        const words = (command.match(/"[^"]*"|\S+/g) ?? []).map((w) => w.replace(/^"|"$/g, ""))
        const [program, name, ...args] = words.map((w) =>
          w === "<what you did>" ? "Folded in" : w,
        )
        expect([program, name]).toEqual(["qualitylayer", "question"])
        const result = await questionCmd(
          asTask,
          args.filter((arg) => arg !== "--json"),
        )
        expect(result.ok ? "ok" : `${command}: ${result.error.message}`).toBe("ok")
      }
    }
    const saved = `The person's answer to question ${number} is saved; Approve stays locked until you fold it into the Plan.`
    // Each reply the agent may read in this state: gate open, and the wait for the approval.
    const replies = async () => {
      // gate open says it instead of "ready for the person".
      const reopened = await open(mem.ctx, task, DOC)
      if (!reopened.ok) throw new Error(reopened.error.message)
      expect(reopened.data.message).toContain(saved)
      // The wait returns at once with the move instead of waiting on a decision that cannot come.
      const waited = await wait(mem.ctx, task)
      expect(waited.ok && waited.data).toMatchObject({
        decision: "pending",
        status: expect.any(String),
      })
      const thens = [
        reopened.data.then_do,
        waited.ok && "then_do" in waited.data ? waited.data.then_do : null,
      ]
      expect(new Set(thens).size).toBe(1)
      return { then_do: reopened.data.then_do, message: String(reopened.data.message) }
    }
    // Not read yet: the move is to read the answer; a reply now would be refused.
    const unread = await replies()
    expect(unread.then_do).toBe("qualitylayer question poll --batch plan-late --json")
    expect(unread.message).toContain("Read")
    await run(unread.then_do)
    // Read: the move is the reply that records the fold.
    const read = await replies()
    expect(read.then_do).toBe(
      `qualitylayer question reply switch --text "<what you did>" --answer-at ${at}`,
    )
    await run(read.then_do)
    // Folded: every reply is back to waiting on the person, as before.
    const again = await open(mem.ctx, task, DOC)
    if (!again.ok) throw new Error(again.error.message)
    expect([again.data.message, again.data.then_do]).toEqual([
      opened.data.message,
      opened.data.then_do,
    ])
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
  })

  test("writes a pending gate and stamps the task's gate field", async () => {
    const { mem, task } = await planTask()
    const result = await open(mem.ctx, task, DOC)
    expect(result.ok).toBe(true)
    const gate = await readGateFile(mem, task)
    expect(gate.target).toBe(DOC)
    expect(gate.decision).toBe("pending")
    expect(parseDoc(await mem.ctx.fs.readFile(readmePath(task))).frontmatter?.gate).toBe("plan")
  })

  test("every gate waits for the user: nothing is approved by policy", async () => {
    const { mem, task } = await planTask()
    const result = await open(mem.ctx, task, DOC)
    expect(result.ok && "auto" in result.data).toBe(false)
    expect((await readGateFile(mem, task)).decision).toBe("pending")
  })

  test("no document but the Plan opens a gate: the others are refused with the one this flow has", async () => {
    const { mem, task } = await planTask()
    for (const other of [
      "README.md",
      "agents/01-plan.md",
      "02-implement.md",
      "03-verify.md",
      "01-discuss.md",
    ]) {
      const refused = await open(mem.ctx, task, other)
      expect([other, !refused.ok && refused.error.message]).toEqual([other, ONE_GATE])
    }
    const final = await open(mem.ctx, task, "final")
    expect(!final.ok && final.error.message).toContain(`at stage "plan"`)
  })

  test("Approve stamps the Plan, snapshots the commands and moves to Implement", async () => {
    const { mem, task } = await planTask()
    expect(reviewTargets(DOC)).toEqual(["01-plan.md"])
    await open(mem.ctx, task, DOC)
    await record(mem.ctx, task, "approved")
    const building = { ...task, stage: "implement" } as Task
    for (const name of ["01-plan.md"]) {
      const fm = parseDoc(await mem.ctx.fs.readFile(join(task.dir, name))).frontmatter
      expect([name, fm?.approved, typeof fm?.review_digest]).toEqual([name, true, "string"])
    }
    const readme = parseDoc(await mem.ctx.fs.readFile(readmePath(task))).frontmatter
    expect(readme?.stage).toBe("implement")
    expect(readme?.gate).toBeNull()
    expect(await approvalCurrent(mem.ctx, building, DOC)).toBe(true)
    expect((await readBaseline(mem.ctx, building))?.commands?.all).toEqual(["bun test"])
  })

  test("the cards are the build session's: writing or changing them keeps the Plan's approval, a changed Plan expires it", async () => {
    const { mem, task } = await planTask()
    await open(mem.ctx, task, DOC)
    await record(mem.ctx, task, "approved")
    await wait(mem.ctx, task)
    const building = { ...task, stage: "implement" } as Task
    const before = await gateRevision(mem.ctx, building, DOC)
    await writeCardsIn(mem.ctx.fs, task.dir, TASK_CARDS)
    expect(await gateRevision(mem.ctx, building, DOC)).toBe(before)
    await writeCardsIn(mem.ctx.fs, task.dir, TASK_CARDS.replace("- [ ] T1", "- [x] T1"))
    expect(await approvalCurrent(mem.ctx, building, DOC)).toBe(true)
    await writePlan(
      mem,
      task,
      PLAN.replace("Then the help text names the flag.", "Then the help text names it."),
    )
    expect(await approvalCurrent(mem.ctx, building, DOC)).toBe(false)
  })
})

describe("gate.wait", () => {
  test("opening a gate that still waits on the same revision answers with the same gate id", async () => {
    const { mem, task } = await planTask()
    const first = await open(mem.ctx, task, DOC)
    const second = await open(mem.ctx, task, DOC)
    if (!first.ok || !second.ok) throw new Error("both opens must succeed")
    expect(second.data.gateId).toBe(first.data.gateId)
    expect(second.data.opened).toBe(first.data.opened)
    // A changed document is a new review: its older id is refused.
    const doc = join(task.dir, DOC)
    await mem.ctx.fs.writeFile(doc, `${await mem.ctx.fs.readFile(doc)}\nOne more line.\n`)
    const third = await open(mem.ctx, task, DOC)
    if (!third.ok) throw new Error("the reopened gate must open")
    expect(third.data.gateId).not.toBe(first.data.gateId)
  })

  test("with no open gate it fails with no_gate", async () => {
    const { mem, task } = await planTask()
    const outcome = await wait(mem.ctx, task)
    expect(!outcome.ok && outcome.error.code).toBe("no_gate")
  })
})

describe("settle", () => {
  test("applies a decision exactly once", async () => {
    const { mem, task } = await planTask()
    await open(mem.ctx, task, DOC)
    await record(mem.ctx, task, "approved")
    const decided = await pendingDecision(mem.ctx, task)
    if (decided === null) throw new Error("expected a decision")
    expect((await settle(mem.ctx, task, decided)).ok).toBe(true)
    expect(parseDoc(await mem.ctx.fs.readFile(readmePath(task))).frontmatter?.stage).toBe(
      "implement",
    )
    expect(await pendingDecision(mem.ctx, { ...task, stage: "implement" })).toBeNull()
    const settled = await readGateFile(mem, task)
    const second = await settle(mem.ctx, { ...task, stage: "implement" }, settled)
    expect(second.ok && second.data.decision).toBe("approved")
    expect(parseDoc(await mem.ctx.fs.readFile(readmePath(task))).frontmatter?.stage).toBe(
      "implement",
    )
  })

  test("a decision recorded after a timeout is picked up by pendingDecision; a settled gate takes no second one", async () => {
    const { mem, task } = await planTask()
    await open(mem.ctx, task, DOC)
    await wait(mem.ctx, task, { untilDecided: true })
    await record(mem.ctx, task, "approved")
    const decided = await pendingDecision(mem.ctx, task)
    expect(decided?.decision).toBe("approved")
    if (decided === null) return
    await settle(mem.ctx, task, decided)
    const again = await record(mem.ctx, task, "approved")
    expect(!again.ok && again.error.code).toBe("no_gate")
  })

  test("an approval stands when the Plan changed after the gate opened", async () => {
    const { mem, task } = await planTask()
    await open(mem.ctx, task, DOC)
    await writePlan(
      mem,
      task,
      PLAN.replace("Then the help text names the flag.", "Then the help names it."),
    )
    const recorded = await record(mem.ctx, task, "approved")
    expect(recorded.ok).toBe(true)
  })
})

describe("gate targets", () => {
  /** A task in the build, with an empty build log on disk. */
  async function buildTask() {
    const { mem, task } = await planTask()
    await patchReadme(mem.ctx, task, { stage: "implement" })
    await mem.ctx.fs.writeFile(join(task.dir, "02-implement.md"), "# Build log\n\n## Summary\n")
    return { mem, task: { ...task, stage: "implement" } as Task }
  }

  test("no slice, and no other document, opens as a gate for the user", async () => {
    const { mem, task } = await buildTask()
    for (const target of ["slice-1", "02-implement.md"]) {
      const refused = await open(mem.ctx, task, target)
      expect(!refused.ok && refused.error.message).toContain("This flow has one gate")
    }
  })
})

describe("the final gate of a task", () => {
  /** A task whose judgement passed: Verify turned to the person, its file created and, unless told not to, written. */
  async function inReview(written = true) {
    const f = await verifyFixture()
    await f.judge()
    const task = await f.reload()
    await ensureDraftDescription(f.ctx, task)
    if (written) await writeAgentVerify(f)
    return { f, task }
  }

  test("a test the reviewer added is run by the project checks before the review opens, another task's file is not", async () => {
    const f = await verifyFixture()
    await f.judge(true, false)
    await f.clock.sleep(1_000)
    await f.addNewFile("tests/edge.test.ts", "// the reviewer's\n")
    const read = await verifyVerbCmd(f.ctx, "judge")
    expect(read).toMatchObject({
      ok: true,
      data: { phase: "verify", command: "qualitylayer verify --json" },
    })
    expect(JSON.stringify(read)).toContain("tests/edge.test.ts")
    const task = await f.reload()
    expect(await readGate(f.ctx, task)).toBeNull()

    await f.clock.sleep(1_000)
    await f.recordChecks()
    await f.clock.sleep(1_000)
    await f.addNewFile("tests/other.test.ts", "// another task's\n")
    await recordEdits(f.ctx, {
      repo: { id: task.repoId, root: task.repoRoot },
      key: "bbbb444455556666",
      task: "another-task",
      cwd: task.repoRoot,
      paths: ["tests/other.test.ts"],
    })
    expect(await verifyVerbCmd(f.ctx, "judge")).toMatchObject({
      ok: true,
      data: { phase: "final" },
    })
  })

  test("what a review leaves open: a security finding however it is written, a small task's green checks nothing, an untrue page claim one correction, a red check the agent's reason", async () => {
    const small = await verifyFixture(undefined, { small: true, independentReview: false })
    const built = await small.reload()
    for (const { id } of (await proofOf(small.ctx, built)).steps)
      await runStep(small.ctx, built, [id], "true", async () => ({ exit: 0, output: "", ms: 1 }))
    const green = { ok: true, checks: [], security: [], qlty: { introduced: [] } }
    const report = green as unknown as Parameters<typeof maybeFastPassSmallTask>[1]
    expect(await maybeFastPassSmallTask(small.ctx, report, true)).toMatchObject({
      fast_path: "small",
      next: "qualitylayer verify judge",
    })
    // The App reads the task while the page is drawn.
    expect(await ensureFinalReview(small.ctx, await small.reload())).toBeNull()
    expect(await verifyVerbCmd(small.ctx, "judge")).toMatchObject({ data: { phase: "final" } })
    expect(await readGate(small.ctx, await small.reload())).toMatchObject({ target: "final" })

    const f = await verifyFixture()
    const holds = "page: it holds against this source"
    const note = "page untrue: it says both widths were captured, only one was"
    await f.judge(true, false, {
      block: (n, pass) =>
        iterationBlock(n, pass, false, `it${n}-runtime.txt`).replace(
          "\n**Pictures:**",
          `- [NOTE] review: ${holds}\n- [NOTE] review: ${note}\n\n**Pictures:**`,
        ),
    })
    const read = await verifyVerbCmd(f.ctx, "judge")
    expect(read).toMatchObject({
      ok: true,
      data: { phase: "verify", then_do: "qualitylayer verify judge" },
    })
    expect(JSON.stringify(read)).toContain(note)
    expect(JSON.stringify(read)).not.toContain(holds)
    expect(await readGate(f.ctx, await f.reload())).toBeNull()

    const opened = await verifyVerbCmd(f.ctx, "judge")
    expect(opened).toMatchObject({ ok: true, data: { phase: "final" } })
    expect(JSON.stringify(opened)).not.toContain(note)
    expect(await readGate(f.ctx, await f.reload())).toMatchObject({ target: "final" })

    // A security finding holds the change in any wording; a line that cannot be read is given back.
    const risky = await verifyFixture(undefined, { trust: "a webhook" })
    const log = join((await risky.reload()).dir, "agents/03-verify.md")
    const clean = await risky.ctx.fs.readFile(log)
    const found = async (line: string) => {
      await risky.ctx.fs.writeFile(log, clean.replace(/(\*\*Result:\*\* done.*\n)/, `$1${line}\n`))
      const reply = await verifyVerbCmd(risky.ctx, "judge")
      return reply.ok ? [reply.data.quality_step, JSON.stringify(reply.data)] : [reply.error.code]
    }
    expect((await found("- Dropped: a medium one, test code only"))[0]).toBeUndefined()
    expect((await found("- [ ] **S1**: High · src/main.ts:1 · unchecked"))[0]).toBe("fix")
    const twins = "- [ ] S1 high · src/main.ts:1 · unchecked\n- [ ] S1 high · src/main.ts:9 · leaks"
    const [twice, second] = await found(twins)
    expect(twice).toBe("rewrite")
    expect(second).toContain("src/main.ts:9 · leaks")
    const [step, said] = await found("S1 lets anyone in, src/main.ts:1")
    expect(step).toBe("rewrite")
    expect(said).toContain("S1 lets anyone in, src/main.ts:1")

    // A red check is the agent's to fix, never a question; the review opens with it only for a reason.
    const reviewRed = async (now: string, before: string) => {
      const red = await verifyFixture()
      await red.recordChecks(1, now)
      const task = await red.reload()
      await appendEvent(red.ctx, task, { event: "gate_approved", from: "plan" })
      await red.clock.sleep(1_000)
      const file = join(task.runtimeDir, "checks.json")
      const records = JSON.parse(await red.ctx.fs.readFile(file)) as CheckRecord[]
      const log = join(task.runtimeDir, "checks/base.log")
      await red.ctx.fs.writeFile(log, before)
      const last = records.at(-1) as CheckRecord
      const base = { ...last, log, scope: "base", revision: await buildBase(red.ctx, task) }
      await red.ctx.fs.writeFile(file, JSON.stringify([...records, base]))
      const held = await red.judge(true, true, { recordChecks: false })
      expect(held).toMatchObject({ ok: true, data: { phase: "verify" } })
      expect(JSON.stringify(held)).toContain("verify keep-red")
      expect(held.ok && held.data.question).toBeUndefined()
      expect(await readGate(red.ctx, task)).toBeNull()
      expect(await verifyVerbCmd(red.ctx, "keep-red")).toMatchObject({ ok: false })
      const why = "it needs the licence server"
      expect(await verifyVerbCmd(red.ctx, "keep-red", { why })).toMatchObject({
        ok: true,
        data: { phase: "final" },
      })
      return (await projectChecks(red.ctx, task, await readCheckRecords(red.ctx, task))).red
    }
    const unnamed = "the runner stopped\n"
    const [a, b] = ["(fail) old one\n", "(fail) old one\n(fail) new one\n"]
    const why = async (now: string, before: string) => (await reviewRed(now, before))[0]?.why
    // What names no test is red before only when it says the same, whatever the time it took.
    expect(await why(`${unnamed}in 1.2s\n`, `${unnamed}in 340ms\n`)).toBe(
      "Red before this change: it needs the licence server",
    )
    const silent = '$ make check\nerror: script "check" exited with code 1\n'
    for (const [now, before] of [
      ["2 labels differ\n", "1 labels differ\n"],
      ["1c1\n< a\n> b\n", "1c1\n< a\n> c\n"],
      [silent, silent],
    ] as const)
      expect(await why(now, before)).toBe("Not known to be red before: it needs the licence server")
    expect(await why(a, a)).toBe("Red before this change: it needs the licence server")
    expect(await why(b, a)).toBe("New with this change: it needs the licence server")
  })

  test("words typed on a confirm question reach the agent as the person's note, never as a confirmation", async () => {
    const { f, task } = await inReview()
    const log = join(task.dir, "agents/03-verify.md")
    await f.ctx.fs.writeFile(
      log,
      (await f.ctx.fs.readFile(log)).replace(
        "[PASS] done 1: the flag printed the version and exited 0",
        "[USER] done 1: confirm using the live account",
      ),
    )
    const opened = await open(f.ctx, task, "final")
    if (!opened.ok) throw new Error(opened.error.message)
    const gate = await readGate(f.ctx, task)
    if (gate === null) throw new Error("no gate")
    const applied = await applyGatePick(f.ctx, task, gate, {
      item: "verify:confirm:done:1",
      pick: "Look it up yourself, it is in the docs",
      by: "cockpit",
    })
    expect(applied).toEqual({ ok: true, data: "recorded" })
    const note = (await readComments(f.ctx, task)).find((c) => c.item === "verify:confirm:done:1")
    expect(note).toMatchObject({ kind: "record", remark: "Look it up yourself, it is in the docs" })
    expect(await readAttestations(f.ctx, task)).toEqual([])
  })

  test("the confirm label on a point only the person can check records their confirmation", async () => {
    const { f, task } = await inReview()
    const log = join(task.dir, "agents/03-verify.md")
    await f.ctx.fs.writeFile(
      log,
      (await f.ctx.fs.readFile(log)).replace(
        "[PASS] done 1: the flag printed the version and exited 0",
        "[USER] done 1: confirm using the live account",
      ),
    )
    const opened = await open(f.ctx, task, "final")
    if (!opened.ok) throw new Error(opened.error.message)
    const gate = await readGate(f.ctx, task)
    if (gate === null) throw new Error("no gate")
    const applied = await applyGatePick(f.ctx, task, gate, {
      item: "verify:confirm:done:1",
      pick: "Confirmed",
      by: "cockpit",
    })
    expect(applied).toEqual({ ok: true, data: "recorded" })
    expect(await readAttestations(f.ctx, task)).toMatchObject([{ item: "done:1", by: "you" }])
  })

  test("an approval of an earlier review is refused, the Approve in the picker counts", async () => {
    for (const [pick, decision] of [
      ["Request changes", "changes"],
      ["(Recommended) Approve — Nothing is pushed", "approved"],
    ] as const) {
      const { f, task } = await inReview()
      const opened = await open(f.ctx, task, "final")
      if (!opened.ok) throw new Error(opened.error.message)
      const gate = await readGate(f.ctx, task)
      if (gate === null) throw new Error("no gate")
      const old = { by: "cockpit", gateId: "earlier-review" } as const
      expect(await record(f.ctx, task, "approved", old)).toMatchObject({
        ok: false,
        error: { code: "no_gate" },
      })
      const applied = await applyGatePick(f.ctx, task, gate, { item: undefined, pick, by: "chat" })
      expect(applied).toEqual({ ok: true, data: "recorded" })
      expect((await readGate(f.ctx, task))?.decision).toBe(decision)
    }
  })
})
