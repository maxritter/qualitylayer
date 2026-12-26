import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { questionCmd } from "../../src/cli/commands/question.ts"
import { readAttestations } from "../../src/core/attestations.ts"
import { parseDoc } from "../../src/core/docs/frontmatter.ts"
import { NAMES } from "../../src/core/docs/names.ts"
import { readBaseline } from "../../src/core/gate/baseline.ts"
import {
  addBuildComment,
  putDrafts,
  putItemAnswer,
  readComments,
  takeImmediate,
} from "../../src/core/gate/comments.ts"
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
import { approvalCurrent, gateRevision, reviewTargets } from "../../src/core/gate/revision.ts"
import { readRefusal } from "../../src/core/live/read.ts"
import { recordCall } from "../../src/core/live/record.ts"
import { implementStop } from "../../src/core/next/implement.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { planReviewDigest } from "../../src/core/review/plan-input.ts"
import { ensureDraftDescription } from "../../src/core/ship/closing-record.ts"
import { bindSession } from "../../src/core/task/binding.ts"
import { TERMINAL_YOUR_TURN } from "../../src/core/task/chat-questions.ts"
import { NOT_AN_APPROVAL, recordPrompt } from "../../src/core/task/prompts.ts"
import {
  answerBatch,
  askBatch,
  pollBatch,
  readBatch,
  replyBatch,
} from "../../src/core/task/question-batch.ts"
import { createTask, patchReadme, readmePath, type Task } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { taskSummary } from "../../src/server/api.ts"
import { writeCardsIn } from "../helpers/cardFiles.ts"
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

  test("a new Plan revision refuses typed approval of the earlier gate", async () => {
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
    expect((await readGateFile(mem, task)).decision).toBe("pending")
  })

  test("words that are not an approval are refused the same way on every wake, and the person's own approve still goes through", async () => {
    // The kept release-gate run: a fixed "go with your recommendation" woke the build agent five
    // times at the open gate. Each wake recorded it as an approval and was refused; the agent could
    // only ask the person again. The refusal holds (only the person approves), names that move, and
    // leaves the gate open for their words; nothing about it is the agent's to fix, so it is not
    // a refusal the App counts against the agent.
    const { mem, task } = await planTask(
      memCtx({ env: { HOME: "/home/test", CLAUDE_CODE_SESSION_ID: "wake-session" } }),
    )
    await bindSession(mem.ctx, task)
    expect((await open(mem.ctx, task, DOC)).ok).toBe(true)
    const said = async (words: string) => {
      mem.clock.set(mem.clock.now() + 5000)
      await mem.fs.writeFile(
        "/home/test/.claude/projects/-repo/wake-session.jsonl",
        JSON.stringify({
          type: "user",
          sessionId: "wake-session",
          timestamp: mem.clock.now(),
          message: { role: "user", content: words },
        }),
      )
      await recordPrompt(mem.ctx, { session: "wake-session", prompt: words })
    }
    const wake =
      "Go with your recommendation for anything you asked; I have no further preferences. Continue the workflow."
    const replies = new Set<string>()
    for (let wakes = 0; wakes < 5; wakes++) {
      await said(wake)
      const refused = await gateCmd(mem.ctx, ["decide", "approve", "--asked", wake])
      expect(refused.ok).toBe(false)
      if (refused.ok) return
      expect(refused.error.code).toBe("bad_args")
      replies.add(refused.error.message)
      await recordCall(mem.ctx, "gate", ["decide", "approve"], refused, () => 42)
      expect((await readGateFile(mem, task)).decision).toBe("pending")
    }
    // The bench (8f4376235-three-SB): the words were the person's, exactly; the reply said they were
    // not, so every agent re-quoted them. It says what is missing and the one move left.
    expect([...replies]).toEqual([NOT_AN_APPROVAL])
    expect(NOT_AN_APPROVAL).toContain("do not approve")
    expect(NOT_AN_APPROVAL).toContain("qualitylayer next")
    expect(NOT_AN_APPROVAL).not.toContain("not in a message")
    // The calls were seen (the live record knows the last one) and none counted as a refusal.
    expect(await mem.fs.exists(join(task.runtimeDir, "live", "cli.json"))).toBe(true)
    expect(await readRefusal(mem.ctx, task)).toBeNull()
    // The person says it themselves: the same gate takes it.
    await said("Approve Plan")
    expect((await gateCmd(mem.ctx, ["decide", "approve", "--asked", "Approve Plan"])).ok).toBe(true)
    expect((await readGateFile(mem, task)).decision).toBe("approved")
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
  test("a generated artifact is reviewed with the complete Plan without an invented choice", async () => {
    const { mem, task } = await planTask(memCtx(), "app")
    await writePlan(
      mem,
      task,
      PLAN.replace(
        "## Approach",
        "## Interface\n\n```artifact\nartifacts/screen.html\n```\n\n## Approach",
      ),
    )
    await mem.ctx.fs.writeFile(
      join(task.dir, "artifacts/screen.html"),
      "<!doctype html><html><head><title>Screen</title></head><body><p>Artifact</p></body></html>",
    )
    const opened = await open(mem.ctx, task, DOC)
    expect(opened.ok ? "ok" : JSON.stringify(opened.error)).toBe("ok")
    if (opened.ok) expect(opened.data.chat_review).toEqual([])
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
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
  test("ordinary engineering proposals do not invent approval questions", async () => {
    const { mem, task } = await planTask(memCtx(), "app")
    const opened = await open(mem.ctx, task, DOC)
    expect(opened.ok).toBe(true)
    if (opened.ok) expect(opened.data.chat_review).toEqual([])
    expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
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

  test("a legacy Plan review remains readable without claiming current revision coverage", async () => {
    const { mem, task } = await planTask()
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
      }),
    )
    const opened = await open(mem.ctx, task, DOC)
    expect(opened.ok && opened.data.message).toContain("has no saved Plan revision")
    const gate = await readGateFile(mem, task)
    expect(gate.planReviewCoverage).toBe("unknown")
    expect(gate.reviewed).toBeUndefined()
    expect(gate.waitsFor).toBeUndefined()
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

  test("an answered batch that is not late leaves Approve as it was", async () => {
    const { mem, task } = await planTask()
    expect((await open(mem.ctx, task, DOC)).ok).toBe(true)
    const asked = await askBatch(mem.ctx, task, {
      id: "plan-plain",
      questions: [
        {
          id: "name",
          points: [1],
          question: "Which flag name?",
          choices: [{ label: "--version" }, { label: "-v" }],
          recommended: 0,
        },
      ],
    })
    expect(asked.ok).toBe(true)
    expect(
      (await answerBatch(mem.ctx, task, { batch: "plan-plain", id: "name", choice: 0 })).ok,
    ).toBe(true)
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

  test("a block the build added to the Plan is approved with the final review, not the Plan's own", async () => {
    const { mem, task } = await planTask()
    await open(mem.ctx, task, DOC)
    await record(mem.ctx, task, "approved")
    await wait(mem.ctx, task)
    const implementing = { ...task, stage: "implement" } as Task
    const plan = join(task.dir, DOC)
    const before = await gateRevision(mem.ctx, implementing, DOC)
    await mem.ctx.fs.writeFile(
      plan,
      `${(await mem.ctx.fs.readFile(plan)).trimEnd()}\n\n> [!ADDED] build · from your feedback\n> - **The flag is also -V.**\n`,
    )
    expect(await gateRevision(mem.ctx, implementing, DOC)).toBe(before)
    expect(await approvalCurrent(mem.ctx, implementing, DOC)).toBe(true)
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

describe("comments on the build", () => {
  test("a general remark saved on the build tab leaves a comment on a build item as it was", async () => {
    const { mem, task } = await planTask()
    const anchored = await addBuildComment(
      mem.ctx,
      task,
      { kind: "slice", id: "1" },
      "Show the empty argument too",
    )
    await putDrafts(mem.ctx, task, "build", [{ quote: "", remark: "A general remark" }])
    const kept = (await readComments(mem.ctx, task)).find((c) => c.id === anchored.id)
    expect(kept?.build).toEqual({ kind: "slice", id: "1" })
    expect(kept?.remark).toBe("Show the empty argument too")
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

  test("the review remains approvable when the agent stopped before replacing document guidance", async () => {
    const { f, task } = await inReview(false)
    const file = join(task.dir, "03-verify.md")
    expect(await f.ctx.fs.readFile(file)).toContain('<!-- optional section "Why"')
    const refused = await open(f.ctx, task, "final")
    expect(refused.ok).toBe(true)
    await writeAgentVerify(f)
    expect((await open(f.ctx, task, "final")).ok).toBe(true)
  })

  test("generated document and bookkeeping edits leave final code authority unchanged", async () => {
    const { f, task } = await inReview()
    const before = await gateRevision(f.ctx, task, "final")
    for (const name of ["03-verify.md", "agents/03-verify.md", "02-implement.md"]) {
      const path = join(task.dir, name)
      const text = await f.ctx.fs.readFile(path)
      await f.ctx.fs.writeFile(path, `${text}\nan edit\n`)
      expect(await gateRevision(f.ctx, task, "final")).toBe(before)
      await f.ctx.fs.writeFile(path, text)
      expect(await gateRevision(f.ctx, task, "final")).toBe(before)
    }
  })

  test("new raw output and the generated pull-request body do not replace the reviewed code identity", async () => {
    const { f, task } = await inReview()
    const before = await gateRevision(f.ctx, task, "final")
    await f.ctx.fs.mkdir(join(task.dir, "records"))
    await f.ctx.fs.writeFile(join(task.dir, "records/pull-request-body.md"), "A generated copy.\n")
    expect(await gateRevision(f.ctx, task, "final")).toBe(before)
    await f.ctx.fs.writeFile(join(task.dir, "records/check-output.txt"), "Actual check evidence.\n")
    expect(await gateRevision(f.ctx, task, "final")).toBe(before)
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

  test("native picker approval labels with leading (Recommended) and detail suffix approve cleanly", async () => {
    const { f, task } = await inReview()
    const opened = await open(f.ctx, task, "final")
    if (!opened.ok) throw new Error(opened.error.message)
    const gate = await readGate(f.ctx, task)
    if (gate === null) throw new Error("no gate")
    const applied = await applyGatePick(f.ctx, task, gate, {
      item: undefined,
      pick: "(Recommended) Approve — Nothing is pushed",
      by: "chat",
    })
    expect(applied).toEqual({ ok: true, data: "recorded" })
    expect((await readGate(f.ctx, task))?.decision).toBe("approved")
  })
})
