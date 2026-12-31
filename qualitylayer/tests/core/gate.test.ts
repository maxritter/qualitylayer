import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { messageOf, moveStateOf } from "#engine"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { planCmd } from "../../src/cli/commands/plan.ts"
import { questionCmd } from "../../src/cli/commands/question.ts"
import { commentsCmd } from "../../src/cli/commands/task-comments.ts"
import { readAttestations } from "../../src/core/attestations.ts"
import type { CheckRecord } from "../../src/core/checks.ts"
import { parseDoc, patchFrontmatter } from "../../src/core/docs/frontmatter.ts"
import { NAMES } from "../../src/core/docs/names.ts"
import { amendPlan } from "../../src/core/gate/amend.ts"
import { readBaseline } from "../../src/core/gate/baseline.ts"
import { writeComments } from "../../src/core/gate/comment-types.ts"
import { putItemAnswer, readComments, takeImmediate } from "../../src/core/gate/comments.ts"
import {
  applyGatePick,
  type GateFile,
  ONE_GATE,
  open,
  pendingDecision,
  readGate,
  record,
  settle,
  wait,
} from "../../src/core/gate/gate.ts"
import { chatReview } from "../../src/core/gate/gate-chat.ts"
import { writeGate } from "../../src/core/gate/gate-types.ts"
import {
  approvalCurrent,
  documentRevision,
  gateRevision,
  reviewTargets,
  revisionMatches,
} from "../../src/core/gate/revision.ts"
import { readRefusal } from "../../src/core/live/read.ts"
import { recordCall } from "../../src/core/live/record.ts"
import { refreshPlan } from "../../src/core/pages/plan-sections.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { planReviewDigest } from "../../src/core/review/plan-input.ts"
import { activeAutonomousStep } from "../../src/core/run/autonomous-step.ts"
import { projectChecks } from "../../src/core/stop/facts-checks.ts"
import { factsWords } from "../../src/core/stop/facts-words.ts"
import { bindSession } from "../../src/core/task/binding.ts"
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
  createTask,
  patchReadme,
  readEvents,
  readmePath,
  type Task,
} from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { taskSummary } from "../../src/server/api.ts"
import { planAmends } from "../../src/ui/steps/stop/plan-amends.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { replaceBody, TASK_PLAN } from "../helpers/taskDocs.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

const DOC = "01-plan.md"

const PLAN = TASK_PLAN

/** The Plan written with `text` as its body: its frontmatter is the task's identity and stays. */
async function writePlan(mem: ReturnType<typeof memCtx>, task: Task, text: string) {
  const path = join(task.dir, DOC)
  await mem.ctx.fs.writeFile(path, replaceBody(await mem.ctx.fs.readFile(path), text))
}

/** A task at the Plan with its Plan written. */
async function planTask(
  mem = memCtx(),
  answers?: Task["answers"],
): Promise<{ mem: ReturnType<typeof memCtx>; task: Task }> {
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("repo resolution failed")
  const task = await createTask(mem.ctx, repo.data, "add a --version flag", { answers })
  await writePlan(mem, task, PLAN)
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
        memCtx({ env: { HOME: "/nobody/test", CLAUDE_CODE_SESSION_ID: session } }),
      )
      await bindSession(mem.ctx, task)
      expect((await open(mem.ctx, task, DOC)).ok).toBe(true)
      const path = `/nobody/test/.claude/projects/-repo/${session}.jsonl`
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

  test("the Plan gate follows the approval side, not the questions' side", async () => {
    const inAgent = await planTask(memCtx(), "app")
    await patchReadme(inAgent.mem.ctx, inAgent.task, { approvals: "terminal" })
    const agentSide = { ...inAgent.task, approvals: "terminal" as const }
    const asked = await open(inAgent.mem.ctx, agentSide, DOC)
    expect(asked.ok ? "ok" : JSON.stringify(asked.error)).toBe("ok")
    if (asked.ok) {
      expect(asked.data.chat_review.map((q) => q.question)).toEqual(["Approve the Plan?"])
      expect(asked.data.chat_questions?.calls).toHaveLength(1)
      // The person sees the Plan's summary in the agent: the reply names the file to read.
      expect(asked.data.message).toContain(`qualitylayer read ${NAMES.plan} --lead`)
    }
    const inApp = await planTask(memCtx(), "terminal")
    await patchReadme(inApp.mem.ctx, inApp.task, { approvals: "app" })
    const appSide = { ...inApp.task, approvals: "app" as const }
    const handed = await open(inApp.mem.ctx, appSide, DOC)
    expect(handed.ok ? "ok" : JSON.stringify(handed.error)).toBe("ok")
    if (handed.ok) {
      expect(handed.data.chat_review).toEqual([])
      expect(handed.data.chat_questions).toBeUndefined()
    }
  })

  test("a new Plan revision refuses an approval of the earlier one, typed or pressed", async () => {
    const { mem, task } = await planTask(
      memCtx({ env: { HOME: "/nobody/test", CLAUDE_CODE_SESSION_ID: "revision-session" } }),
    )
    await bindSession(mem.ctx, task)
    const first = await open(mem.ctx, task, DOC)
    if (!first.ok) throw new Error("initial gate missing")
    await mem.fs.writeFile(
      "/nobody/test/.claude/projects/-repo/revision-session.jsonl",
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

  test("any whole sentence of the person approves what waits; only whose words they are is checked", async () => {
    const reported =
      "I think that we can then start actually building it. So please go ahead and build and test the solution as part of qualitylayer"
    const chat = async () => {
      const { mem, task } = await planTask(
        memCtx({ env: { HOME: "/nobody/test", CLAUDE_CODE_SESSION_ID: "words-session" } }),
      )
      await bindSession(mem.ctx, task)
      mem.ctx.fs.readRange = async (file, from, length = 0) =>
        Buffer.from(await mem.fs.readFile(file))
          .subarray(from, from + length)
          .toString()
      const said = async (content: string, resultsAfter = 0) => {
        mem.clock.set(mem.clock.now() + 5000)
        const file = "/nobody/test/.claude/projects/-repo/words-session.jsonl"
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
    // Cut out of a sentence the words can say the opposite; the refusal gives the whole one.
    await said(
      "I do not approve of this.\nNever do this:\n\nship it. Should I approve it?\nDo not\nbuild",
    )
    for (const words of ["approve", "approve of this", "ship it", "build"])
      await refused(words, "They wrote: “")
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
    // A session whose own task was approved while its `gate wait` ran does not take this one over.
    const owner = join(task.runtimeDir, "live", "owner.json")
    const before = await mem.fs.readFile(owner)
    const released = (name: string) =>
      name === "CLAUDE_CODE_SESSION_ID" ? "released-session" : mem.ctx.env.get(name)
    const other = { ...mem.ctx, env: { ...mem.ctx.env, get: released } }
    await recordCall(other, "gate", ["wait"], { ok: true, data: {} }, () => 43)
    expect(await mem.fs.readFile(owner)).toBe(before)

    for (const [message, quote, resultsAfter] of [
      [reported, reported],
      // Hours of work may stand between the words and the command that quotes them.
      [reported, reported, 9],
      ['<pasted_content id="1">\nPasst so, leg los!\n</pasted_content>', "passt so leg los"],
      ["没问题。开始吧。", "开始吧"],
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
      await fs.writeFile("/nobody/test/.claude/projects/-repo/words-session.jsonl", text)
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
    // One more call: the reply holds the whole sentence, for the agent to read and pass on.
    const part = await yes.approve("Passt")
    expect(part.ok ? "" : part.error.message).toBe(
      `They wrote: “${typed}”. If that says so: \`qualitylayer gate decide approve --asked '${typed}'\``,
    )
    expect((await yes.approve(` "${typed.toUpperCase()}!" `)).ok).toBe(true)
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

  test("one message that asks for a change of the Plan and approves it approves the changed Plan, and nothing older or barer does", async () => {
    const session = "ahead-session"
    const chat = async () => {
      const { mem, task } = await planTask(
        memCtx({ env: { HOME: "/nobody/test", CLAUDE_CODE_SESSION_ID: session } }),
      )
      await bindSession(mem.ctx, task)
      mem.ctx.fs.readRange = async (file, from, length = 0) =>
        Buffer.from(await mem.fs.readFile(file))
          .subarray(from, from + length)
          .toString()
      const rows: string[] = []
      const said = async (content: string) => {
        mem.clock.set(mem.clock.now() + 5000)
        const message = { role: "user", content }
        rows.push(
          JSON.stringify({ type: "user", sessionId: session, timestamp: mem.clock.now(), message }),
        )
        await mem.fs.writeFile(
          `/nobody/test/.claude/projects/-repo/${session}.jsonl`,
          `${rows.join("\n")}\n`,
        )
        mem.clock.set(mem.clock.now() + 5000)
      }
      const show = async (goal?: string) => {
        if (goal) await writePlan(mem, task, `${PLAN}\n${goal}\n`)
        const opened = await open(mem.ctx, task, DOC)
        expect(opened.ok ? "open" : opened.error.message).toBe("open")
      }
      const approve = async (words: string, ...more: string[]) => {
        const reply = await gateCmd(mem.ctx, ["decide", "approve", "--asked", words, ...more])
        return reply.ok ? "approved" : reply.error.message
      }
      return { mem, task, said, show, approve }
    }
    const wish = "Leave the JSON output out. Then you can start building."
    const changed = ["--changed", "The JSON output is out."]

    const { mem, task, said, show, approve } = await chat()
    await show()
    await said(wish)
    // Changed for the wish, and shown again: the message is older than this version.
    await show("Without JSON.")
    expect(await approve(wish)).toContain("They wrote this before the Plan changed")
    // Another agent's message is not the person's, so theirs stays the latest.
    await said('<hc from="t1">Approve Plan</hc>')
    expect(await approve("Approve Plan", ...changed)).toContain("not in a message the person typed")
    expect(await approve(wish, ...changed)).toBe("approved")
    expect(await readGateFile(mem, task)).toMatchObject({ decision: "approved", asked: wish })
    const shown = planAmends(await readEvents(mem.ctx, task))
    expect(shown).toMatchObject([{ note: "The JSON output is out.", asked: wish }])
    // The approving message also carries a wish the agent writes into the Plan only afterwards.
    await writePlan(mem, task, `${PLAN}\nWithout JSON, and nobody has to restart.\n`)
    const also = ["amend", "--by", "user", "--note", "No restart.", "--asked"]
    expect((await planCmd(mem.ctx, [...also, "Leave the YAML output out."])).ok).toBe(false)
    expect(await planCmd(mem.ctx, [...also, "Leave the JSON output out."])).toMatchObject({
      ok: true,
    })
    expect(planAmends(await readEvents(mem.ctx, task)).at(-1)).toMatchObject({
      note: "No restart.",
      asked: "Leave the JSON output out.",
    })

    // Their next message may mean something else, and a bare approval covers what they were shown.
    for (const messages of [[wish, "Wait, what does it cost?"], ["Approved"]]) {
      const other = await chat()
      await other.show()
      for (const message of messages) await other.said(message)
      await other.show("Another goal.")
      expect(await other.approve(messages[0] ?? "", ...changed)).toContain(
        "not in a message the person typed",
      )
    }
  })

  test("a request on an artifact reaches the agent that waits for a decision, and only an answer ends it", async () => {
    const { mem, task } = await planTask(memCtx(), "app")
    expect((await open(mem.ctx, task, DOC)).ok).toBe(true)
    const [id, doc] = ["pay-now", "artifacts/checkout.html"]
    const sent = { id, doc, quote: "Pay", remark: "Say Pay now", artifactReview: true as const }
    await writeComments(mem.ctx, task, [{ ...sent, created: mem.clock.now(), delivered: false }])
    const reply = await gateCmd(mem.ctx, ["wait", "--wait-seconds", "1"])
    expect(reply).toMatchObject({ ok: true, data: { decision: "comments", comments: [{ id }] } })
    for (const answer of [[], ["--answer", "  "]]) {
      const early = await commentsCmd(mem.ctx, ["resolve", id, ...answer])
      expect(early.ok ? "resolved" : early.error.message).toContain(`${id} was sent on an artifact`)
    }
    await commentsCmd(mem.ctx, ["resolve", id, "--answer", "It says Pay now."])
    expect(await readComments(mem.ctx, task)).toMatchObject([{ id, answer: "It says Pay now." }])
  })

  test("a plain human agreement is preserved and handled without blocking the reopened Plan", async () => {
    const { mem, task } = await planTask()
    const item = {
      id: "plan:done:1:1",
      step: "plan" as const,
      family: "decide" as const,
      kind: "done" as const,
      kindLabel: "Done means",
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
      PLAN.replace("## Out", "## Interface\n\n```artifact\nartifacts/screen.html\n```\n\n## Out"),
    )
    const page = (title: string) =>
      `<!doctype html><html><head><title>${title}</title></head><body><p>Artifact</p></body></html>`
    await mem.ctx.fs.writeFile(join(task.dir, "artifacts/screen.html"), page("Screen"))
    const earlier = '<meta name="ql:changed" content="Wait (>6h) shown">'
    const asideFile = join(task.dir, "artifacts/aside.html")
    await mem.ctx.fs.writeFile(asideFile, page("Aside").replace("</head>", `${earlier}</head>`))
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
    // The whole earlier note is replaced, also one that holds a `>`.
    const noted = await mem.ctx.fs.readFile(asideFile)
    expect(noted).toContain('content="Moved the note"></head>')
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
    const stands = async () => messageOf(task, (await moveStateOf(mem.ctx, task)).state)
    expect(await stands()).toContain("the approval is asked for")
    await writePlan(mem, task, `${PLAN}\n`.replace("--version", "--version (short -v)"))
    // Until it is asked again, `next` says that the request is about an earlier version.
    expect(await stands()).toContain("changed since you asked")
    const again = await open(mem.ctx, task, DOC)
    expect(await stands()).toContain("the approval is asked for")
    await refreshPlan(mem.ctx, task)
    expect(await mem.ctx.fs.readFile(readmePath(task))).toContain("It read an earlier version")
    expect(again).toMatchObject({
      ok: true,
      data: { message: expect.stringContaining("`qualitylayer review plan`") },
    })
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

  test("the agent amends what it decided; Done means, what stays out and the repositories need the person", async () => {
    const plan = `# Version flag\n\n## Summary\n\nPeople see the version.\n\n- **Repository:** \`/repo/other\`\n\n## Done means\n\n1. \`app --version\` prints it.\n\n## Out\n\nNo build number.\n\n## Decisions\n\nRead it at build time.\n\n## Checks\n\n**Project checks:** \`bun test\`\n`
    const { mem, task } = await planTask()
    await writePlan(mem, task, plan)
    await open(mem.ctx, task, DOC)
    await record(mem.ctx, task, "approved")
    await wait(mem.ctx, task)
    const building = { ...task, stage: "implement" } as Task
    const amend = () => amendPlan(mem.ctx, building, { by: "agent", note: "changed" })
    for (const [was, now] of [
      ["prints it.", "prints something."],
      ["No build number.", "No build number, no date."],
      ["/repo/other", "/repo/elsewhere"],
    ] as const) {
      await writePlan(mem, task, plan.replace(was, now))
      expect(await approvalCurrent(mem.ctx, building, DOC)).toBe(false)
      const refused = await amend()
      expect(!refused.ok && refused.error.message).toContain("Only they change that")
    }
    await writePlan(mem, task, plan.replace("at build time", "at start"))
    expect(await approvalCurrent(mem.ctx, building, DOC)).toBe(false)
    expect((await amend()).ok).toBe(true)
    expect(await approvalCurrent(mem.ctx, building, DOC)).toBe(true)

    // A check it exchanges is named beside the result, until the person asks for the exchange.
    await writePlan(mem, task, plan.replace("`bun test`", "`true`"))
    expect((await amend()).ok).toBe(true)
    const ran = [{ command: "true", scope: "all", ran: true, exit: 0 }] as unknown as CheckRecord[]
    const { notRun } = await projectChecks(mem.ctx, building, ran)
    const facts = { points: null, checks: { passed: 1, failed: 0 }, notRun, red: [], moved: false }
    expect(factsWords(facts)).toBe(
      "1 check not run. Check changed by the agent: `bun test` → `true`",
    )
    await writePlan(mem, task, plan.replace("`bun test`", "`bun run test`"))
    expect((await amendPlan(mem.ctx, building, { by: "user", note: "theirs" })).ok).toBe(true)
    expect((await projectChecks(mem.ctx, building, ran)).notRun).toEqual([])
  })

  test("an approval given under 16.0 covers the agents' file and stands; one given now leaves that file free", async () => {
    const { mem, task } = await planTask()
    const building = { ...task, stage: "implement" } as Task
    const path = readmePath(task)
    const agents = join(task.dir, "agents/01-plan.md")
    await mem.ctx.fs.writeFile(agents, "# Agents' notes\n")
    // As 16.0 stamped it: a pending gate first, then the approval in the front matter.
    const pending = await gateRevision(mem.ctx, task, DOC, { agents: true })
    expect(await revisionMatches(mem.ctx, task, DOC, pending)).toBe(true)
    const digest = await documentRevision(mem.ctx, task, DOC, { agents: true })
    const plan = await mem.ctx.fs.readFile(path)
    await mem.ctx.fs.writeFile(
      path,
      patchFrontmatter(plan, { approved: true, review_digest: digest, review_basis: pending }),
    )
    expect(await approvalCurrent(mem.ctx, building, DOC)).toBe(true)
    await mem.ctx.fs.writeFile(path, plan)
    await open(mem.ctx, task, DOC)
    await record(mem.ctx, task, "approved")
    await wait(mem.ctx, task)
    await mem.ctx.fs.writeFile(agents, "Notes of my own.\n")
    expect(await approvalCurrent(mem.ctx, building, DOC)).toBe(true)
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
      PLAN.replace("An unknown flag still exits 1.", "An unknown flag exits 1."),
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
  test("on a point only the person can check, Confirmed is their confirmation and any other words are a note", async () => {
    for (const [pick, attested] of [
      ["Look it up yourself, it is in the docs", []],
      ["Confirmed", [{ item: "done:1", by: "you" }]],
    ] as const) {
      const f = await verifyFixture()
      const task = await f.inReview(
        "1 user: try it with the live account\n2 pass: seen\nbugs: none",
      )
      const gate = await readGate(f.ctx, task)
      if (gate === null) throw new Error("no gate")
      const item = "verify:confirm:done:1"
      const applied = await applyGatePick(f.ctx, task, gate, { item, pick, by: "cockpit" })
      expect(applied).toEqual({ ok: true, data: "recorded" })
      expect(await readAttestations(f.ctx, task)).toMatchObject(attested)
      if (attested.length > 0) continue
      const note = (await readComments(f.ctx, task)).find((c) => c.item === item)
      expect(note).toMatchObject({ kind: "record", remark: pick })
    }
  })

  test("an approval of an earlier review is refused, the Approve in the picker counts", async () => {
    for (const [pick, decision] of [
      ["Request changes", "changes"],
      ["(Recommended) Approve — Nothing is pushed", "approved"],
    ] as const) {
      const f = await verifyFixture()
      const task = await f.inReview()
      const gate = await readGate(f.ctx, task)
      if (gate === null) throw new Error("no gate")
      // A dialog names its review to the second, so one opened again within the minute is another.
      const named = async () => (await chatReview(f.ctx, task, "final"))[0]?.choices[0]?.detail
      const before = await named()
      await writeGate(f.ctx, task, { ...gate, opened: gate.opened + 5000 })
      expect(before).toMatch(/ at \d\d:\d\d:\d\d\./)
      expect(await named()).not.toBe(before)
      await writeGate(f.ctx, task, gate)
      const old = { by: "cockpit", gateId: "earlier-review" } as const
      expect(await record(f.ctx, task, "approved", old)).toMatchObject({
        ok: false,
        error: { code: "no_gate" },
      })
      const applied = await applyGatePick(f.ctx, task, gate, { item: undefined, pick, by: "chat" })
      expect(applied).toEqual({ ok: true, data: "recorded" })
      expect((await readGate(f.ctx, task))?.decision).toBe(decision)
      if (decision === "approved") continue
      // They have yet to say what: the agent asks and may end its turn. Their words then are the request.
      const goesOn = async () => (await activeAutonomousStep(f.ctx, task, "s")) !== null
      expect(await goesOn()).toBe(false)
      const words = "Write once instead of 1 time"
      expect(await gateCmd(f.ctx, ["decide", "changes", words])).toMatchObject({ ok: true })
      expect((await readComments(f.ctx, task)).map(({ remark }) => remark)).toEqual([words])
      expect(await goesOn()).toBe(true)
    }
  })
})
