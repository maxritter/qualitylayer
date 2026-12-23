// The Plan's oracle, end to end through the built binary with transcript fixtures in a temporary
// home: a task runs from the agent with the App closed (nothing chosen, the place pick, a Plan
// question, the Plan's open Your call and its approval, all from the picker), then a task whose
// approvals stay in the App, where the picker cannot approve and the App can.

import { beforeAll, expect, test } from "bun:test"
import { appendFile } from "node:fs/promises"
import { join } from "node:path"
import { piSessionDirectory } from "../../src/core/agents/storage.ts"
import { readConfig } from "../../src/core/config.ts"
import { type ChatQuestion, readGate } from "../../src/core/gate/gate.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { PLACE_QUESTION_ID } from "../../src/core/task/place.ts"
import { answeredQuestions, openQuestion } from "../../src/core/task/question.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { archiveInApp } from "../helpers/archiveInApp.ts"
import { approveInCockpit } from "../helpers/cockpit.ts"
import { TASK_PLAN } from "../helpers/taskDocs.ts"
import { walkTaskTo } from "../helpers/taskWalk.ts"
import { terminalSession } from "../helpers/terminal-session.ts"
import { ensureBuilt } from "../helpers/tmpRepo.ts"

beforeAll(ensureBuilt)

type Call = { questions: { id?: string; question: string; options: { label: string }[] }[] }
type Reply = { json: Record<string, unknown>; stdout: string }

const callOf = (reply: Reply): Call => {
  const call = (reply.json.chat_questions as { calls?: Call[] } | undefined)?.calls?.[0]
  if (!call) throw new Error(`no picker call in ${reply.stdout.slice(0, 600)}`)
  return call
}
const labelOf = (call: Call, start: string): string => {
  const label = call.questions[0]?.options.find((option) => option.label.startsWith(start))?.label
  if (!label) throw new Error(`no choice starting "${start}" in ${JSON.stringify(call)}`)
  return label
}

/** The scripted Plan with one open Your call. */
const YOUR_CALL_PLAN = TASK_PLAN.concat(
  [
    "",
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
    "",
  ].join("\n"),
)

const APPROVE_PLAN = {
  id: "review-approve-plan",
  points: [],
  question: "Approve the Plan?",
  choices: ["Approve Plan", "Give feedback", "Show the Plan"],
  recommended: 0,
}

test("a task runs from the agent with the App closed; a later one keeps its approvals in the App", async () => {
  const f = await terminalSession("claude-code")
  const { repo, ctx } = f
  try {
    const found = await resolveRepo(ctx)
    if (!found.ok) throw new Error(found.error.message)
    const taskOf = async (slug: string) => {
      const task = await loadTask(ctx, found.data, slug)
      if (!task) throw new Error(`fixture task ${slug} missing`)
      return task
    }
    const askedWhere = async (slug: string) => {
      const task = await taskOf(slug)
      return [
        ...(await answeredQuestions(ctx, task)).map((answer) => answer.id),
        (await openQuestion(ctx, task))?.id,
      ].includes(PLACE_QUESTION_ID)
    }

    // Nothing chosen: the start asks where, in the picker, before any Plan question.
    const first = await repo.run(["task", "start", "count words", "--title", "Count words"])
    expect(first.json.ok, first.stdout).toBe(true)
    const place = callOf(first)
    expect(place.questions[0]?.question).toContain("Where do you want to answer and approve?")
    for (const start of [
      "Here in Claude Code",
      "In the App",
      "Questions here, approvals in the App",
    ])
      labelOf(place, start)
    await f.picker(place, labelOf(place, "Here in Claude Code"), "pick-place")
    const config = await readConfig(ctx)
    expect(config.answers).toBe("terminal")
    expect(config.approvals ?? config.answers).toBe("terminal")
    expect(config.answerPlaceChosen).toBe(true)

    // A Plan question arrives in the picker, and the pick is the recorded answer.
    const asked = await repo.run([
      "question",
      "ask",
      JSON.stringify({
        id: "scope",
        question: "Count only words?",
        choices: ["Words", "Words and lines"],
        recommended: 0,
        why: "Keeps the change small.",
        points: [],
      }),
    ])
    expect(asked.json.status, asked.stdout).toBe("asked_in_chat")
    await f.picker(callOf(asked), labelOf(callOf(asked), "Words and lines"), "pick-scope")
    const counted = await taskOf(String(first.json.task))
    expect((await answeredQuestions(ctx, counted)).find((a) => a.id === "scope")?.choice).toBe(
      "Words and lines",
    )
    await archiveInApp(repo, String(first.json.task))

    // The next task asks no place. Its gate names the Plan's file; the open Your call comes
    // first, then the approval, both answered in the picker.
    const second = await walkTaskTo(
      repo,
      "Add a version flag",
      "plan-gate",
      undefined,
      [],
      YOUR_CALL_PLAN,
    )
    expect(await askedWhere(second.slug)).toBe(false)
    expect(String(second.reply.your_turn)).toContain("qualitylayer read 01-plan.md --lead")
    const review = second.reply.chat_review as ChatQuestion[]
    expect(review.map((q) => q.item ?? null)).toEqual(["plan:decision:d1", null])
    expect(review.at(-1)?.question).toBe("Approve the Plan?")
    for (const [n, q] of review.entries()) {
      const shown = await repo.run([
        "question",
        "ask",
        "--batch",
        JSON.stringify({ id: `gate-${n}`, questions: [{ ...q, id: `${q.id}-${n}` }] }),
      ])
      expect(shown.json.ok, shown.stdout).toBe(true)
      const call = callOf(shown)
      await f.picker(call, labelOf(call, n === 0 ? "A:" : "Approve Plan"), `pick-gate-${n}`)
    }
    expect((await readGate(ctx, await taskOf(second.slug)))?.decision).toBe("approved")

    // Approvals in the App: the gate hands over to the App, a picker pick approves nothing, and
    // the App's approval does.
    expect((await repo.run(["settings", "set", "approvals", "app"])).json.ok).toBe(true)
    const third = await walkTaskTo(repo, "Add a help flag", "plan-gate")
    expect(await askedWhere(third.slug)).toBe(false)
    expect(third.reply.your_turn).toBeUndefined()
    const handed = (third.reply.chat_review ?? []) as ChatQuestion[]
    expect(handed.some((q) => q.question === "Approve the Plan?")).toBe(false)
    const gateId = String(third.reply.gateId)
    // Asked for the App, the question waits there; an agent that puts it in its picker anyway
    // records nothing.
    const inApp = await repo.run([
      "question",
      "ask",
      JSON.stringify({ ...APPROVE_PLAN, gate: "01-plan.md", gateId }),
      "--wait-seconds",
      "1",
    ])
    expect(inApp.json.chat_questions).toBeUndefined()
    const offered: Call = {
      questions: [
        {
          question: APPROVE_PLAN.question,
          options: APPROVE_PLAN.choices.map((label, n) => ({
            label: n === 0 ? `${label} (Recommended)` : label,
          })),
        },
      ],
    }
    await f.picker(offered, "Approve Plan (Recommended)", "pick-app-gate")
    const helpTask = await taskOf(third.slug)
    expect((await readGate(ctx, helpTask))?.decision).toBe("pending")
    await approveInCockpit(repo, { slug: third.slug })
    expect((await readGate(ctx, helpTask))?.decision).toBe("approved")
  } finally {
    repo.cleanup()
  }
}, 360_000)

test("Pi direct chat_review ql_ask approves without question ask, handles Other feedback and multi-question chat_review without pending loops, and avoids premature Waiting notices", async () => {
  const f = await terminalSession("pi")
  const { repo, ctx } = f
  const piTranscript = join(
    piSessionDirectory(ctx, repo.repo) as string,
    `2026-10-19_${f.session}.jsonl`,
  )
  const writePiToolExchange = async (
    id: string,
    input: Call,
    answers: Record<string, string[]>,
  ) => {
    const at = Date.now() + 2
    await appendFile(
      piTranscript,
      `${JSON.stringify({
        type: "message",
        timestamp: new Date(at).toISOString(),
        message: {
          role: "assistant",
          content: [{ type: "toolCall", id, name: "ql_ask", arguments: input }],
        },
      })}\n${JSON.stringify({
        type: "message",
        timestamp: new Date(at + 1).toISOString(),
        message: {
          role: "toolResult",
          toolCallId: id,
          toolName: "ql_ask",
          isError: false,
          content: [{ type: "text", text: JSON.stringify({ answers }) }],
        },
      })}\n`,
    )
  }
  try {
    const found = await resolveRepo(ctx)
    if (!found.ok) throw new Error(found.error.message)
    const taskOf = async (slug: string) => {
      const task = await loadTask(ctx, found.data, slug)
      if (!task) throw new Error(`fixture task ${slug} missing`)
      return task
    }

    // 1. Choose "Here in Pi": hook activity before transcript flush must not emit premature Waiting notice.
    const started = await repo.run([
      "task",
      "start",
      "fix icloud sync",
      "--title",
      "Fix iCloud sync",
    ])
    expect(started.json.ok, started.stdout).toBe(true)
    const placeCall = callOf(started)
    const preFlushPlace = await (
      await f.picker(placeCall, labelOf(placeCall, "Here in Pi"), "pick-place-pi", false)
    )()
    expect(preFlushPlace.stdout).not.toContain("Waiting for the native client")
    // Now flush transcript and verify `next` reconciles cleanly without needing question poll.
    await f.picker(placeCall, labelOf(placeCall, "Here in Pi"), "pick-place-pi", true)
    const config = await readConfig(ctx)
    expect(config.answers).toBe("terminal")
    expect(config.approvals ?? config.answers).toBe("terminal")
    await archiveInApp(repo, String(started.json.task))

    // 2. Open Plan gate (with TASK_PLAN): verify ready chat_questions alongside chat_review.
    const planRun = await walkTaskTo(
      repo,
      "Fix iCloud entitlements",
      "plan-gate",
      undefined,
      [],
      TASK_PLAN,
    )
    const review = planRun.reply.chat_review as ChatQuestion[]
    expect(review.map((entry) => entry.id)).toContain("review-approve-plan")
    expect((planRun.reply.chat_questions as { tool?: string } | undefined)?.tool).toBe("ql_ask")

    // 3. Direct ql_ask with raw chat_review (NO `question ask` call) and freeform "Other" feedback
    // must record changes cleanly and leave zero stuck pending picker references.
    const rawDirectCall: Call = {
      questions: [
        {
          id: "review-approve-plan",
          question: "Approve the Plan?",
          options: [
            { label: "Approve Plan" },
            { label: "Give feedback" },
            { label: "Show the Plan" },
          ],
        },
      ],
    }
    await f.picker(rawDirectCall, "Use container iCloud.com.example.hexmap", "pick-plan-other")
    const afterOther = await readGate(ctx, await taskOf(planRun.slug))
    expect(afterOther?.decision).toBe("changes")
    const polledOther = await repo.run(["question", "poll", "--task", planRun.slug])
    expect(polledOther.json.native_picker_pending).toBeUndefined()
    expect(polledOther.json.gate).toEqual({ target: "01-plan.md", decision: "changes" })

    // 4. Reopen Plan gate and approve via direct ql_ask (NO `question ask`):
    // hook activity runs before Pi flushes toolResult, then `next` reconciles and `build start` starts Implement.
    const reopened = await repo.run(["gate", "open", "plan", "--task", planRun.slug])
    expect(reopened.json.ok, reopened.stdout).toBe(true)
    const approveCall = callOf(reopened)
    const approveLabel = labelOf(approveCall, "Approve Plan")
    const preFlushApprove = await (
      await f.picker(approveCall, approveLabel, "pick-plan-approve-direct", false)
    )()
    expect(preFlushApprove.stdout).not.toContain("Waiting for the native client")
    // Write Pi's transcript row WITHOUT firing hook picker — simulating `next` / `build start` racing ahead.
    await writePiToolExchange("pick-plan-approve-direct", approveCall, {
      "review-approve-plan": [approveLabel],
    })
    const nextAfter = await repo.run(["next"])
    expect(nextAfter.json.ok, nextAfter.stdout).toBe(true)
    expect((await readGate(ctx, await taskOf(planRun.slug)))?.decision).toBe("approved")
    const buildStarted = await repo.run(["build", "start", "--task", planRun.slug])
    expect(buildStarted.json.ok, buildStarted.stdout).toBe(true)
    expect((await taskOf(planRun.slug)).stage).toBe("implement")
    await archiveInApp(repo, planRun.slug)

    // 5. Multi-question direct chat_review ([Your call d1, Approve the Plan?]) in ONE ql_ask call
    // reconciles both the engineering decision and Plan approval cleanly.
    const multiRun = await walkTaskTo(
      repo,
      "Add iCloud status command",
      "plan-gate",
      undefined,
      [],
      YOUR_CALL_PLAN,
    )
    const multiCall = callOf({ json: multiRun.reply, stdout: JSON.stringify(multiRun.reply) })
    expect(multiCall.questions.length).toBe(2)
    const decisionQ = multiCall.questions[0]
    const approvalQ = multiCall.questions[1]
    if (!decisionQ || !approvalQ) throw new Error("expected 2 chat_review questions")
    const decisionChoice = decisionQ.options[0]?.label
    const approvalChoice = approvalQ.options.find((o) => o.label.startsWith("Approve Plan"))?.label
    if (!decisionChoice || !approvalChoice) throw new Error("missing choices on chat_review call")
    await writePiToolExchange("pick-multi-chat-review", multiCall, {
      [decisionQ.id ?? decisionQ.question]: [decisionChoice],
      [approvalQ.id ?? approvalQ.question]: [approvalChoice],
    })
    const replayMulti = await f.picker(multiCall, approvalChoice, "pick-multi-chat-review", false)
    await replayMulti()
    expect((await readGate(ctx, await taskOf(multiRun.slug)))?.decision).toBe("approved")
  } finally {
    repo.cleanup()
  }
}, 360_000)

test("gate decide approve reconciles a direct chat_review picker approval from transcript when no hook ran", async () => {
  const f = await terminalSession("pi")
  const { repo, ctx } = f
  const piTranscript = join(
    piSessionDirectory(ctx, repo.repo) as string,
    `2026-10-19_${f.session}.jsonl`,
  )
  try {
    const found = await resolveRepo(ctx)
    if (!found.ok) throw new Error(found.error.message)
    expect((await repo.run(["settings", "set", "answers", "terminal"])).json.ok).toBe(true)
    expect((await repo.run(["settings", "set", "approvals", "terminal"])).json.ok).toBe(true)
    const planRun = await walkTaskTo(
      repo,
      "Direct gate decide",
      "plan-gate",
      undefined,
      [],
      TASK_PLAN,
    )
    const approveCall = callOf({ json: planRun.reply, stdout: JSON.stringify(planRun.reply) })
    const at = Date.now() + 2
    await appendFile(
      piTranscript,
      `${JSON.stringify({
        type: "message",
        timestamp: new Date(at).toISOString(),
        message: {
          role: "assistant",
          content: [
            { type: "toolCall", id: "direct-no-hook", name: "ql_ask", arguments: approveCall },
          ],
        },
      })}\n${JSON.stringify({
        type: "message",
        timestamp: new Date(at + 1).toISOString(),
        message: {
          role: "toolResult",
          toolCallId: "direct-no-hook",
          toolName: "ql_ask",
          isError: false,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                answers: { "review-approve-plan": [labelOf(approveCall, "Approve Plan")] },
              }),
            },
          ],
        },
      })}\n`,
    )
    const decided = await repo.run(["gate", "decide", "approve", "--task", planRun.slug])
    expect(decided.json.ok, decided.stdout).toBe(true)
    expect(decided.json.decided).toBe("approved")
    const task = await loadTask(ctx, found.data, planRun.slug)
    if (!task) throw new Error("missing task")
    expect((await readGate(ctx, task))?.decision).toBe("approved")
  } finally {
    repo.cleanup()
  }
}, 360_000)
