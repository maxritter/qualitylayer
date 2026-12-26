import { expect, test } from "bun:test"
import { join } from "node:path"
import { messageOf, moveStateOf } from "#engine"
import { gateModeOf, skipsPlanGate } from "../../src/core/flow.ts"
import { open } from "../../src/core/gate/gate-open.ts"
import {
  type AttentionTaskInput,
  resolveTaskAttention,
} from "../../src/core/interaction-shell/attention.ts"
import {
  consumePendingWakes,
  enqueuePendingWake,
  formatWakePrompt,
  readPendingWakes,
} from "../../src/core/run/pending-wake.ts"
import { askBatch } from "../../src/core/task/question-batch-ask.ts"
import { appendEvent, createTask, patchReadme } from "../../src/core/task/store.ts"
import { postVerifyFeedback } from "../../src/server/verify-feedback.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"

async function makeMemTask(gateMode?: "two-gates" | "verify-only" | "autonomous") {
  const mem = memCtx({ cwd: "/repo" })
  mem.clock.set(1_758_000_000_000)
  const repo = { root: "/repo", id: "repo-1234567890ab", commonDir: "/repo/.git" }
  await mem.fs.mkdir("/repo/.git")
  // Questions and approvals in the App, whatever screen the test machine has: a headless Linux
  // runner would otherwise start the task in the terminal (`placeFor`).
  const task = await createTask(mem.ctx, repo, "Test auto gate", {
    title: "Test auto gate",
    type: "feature",
    answers: "app",
  })
  await patchReadme(mem.ctx, task, { branch: "feat/test-auto" })
  if (gateMode) {
    await patchReadme(mem.ctx, task, { gate_mode: gateMode })
  }
  await mem.fs.writeFile(
    join(mem.ctx.home, "projects", repo.id, "project.json"),
    JSON.stringify({ id: repo.id, name: "repo", paths: [repo.root], lastSeen: mem.clock.now() }),
  )
  return { mem, repo, task: { ...task, ...(gateMode ? { gateMode } : {}) } }
}

test("gateMode helpers normalize values and identify Plan-skipping modes", () => {
  expect(gateModeOf("two-gates")).toBe("two-gates")
  expect(gateModeOf("verify-only")).toBe("verify-only")
  expect(gateModeOf("autonomous")).toBe("autonomous")
  expect(gateModeOf("unknown")).toBe("two-gates")
  expect(skipsPlanGate("two-gates")).toBe(false)
  expect(skipsPlanGate("verify-only")).toBe(true)
  expect(skipsPlanGate("autonomous")).toBe(true)
})

test("pending-wake enqueues, formats all trigger kinds, and consumes atomically once", async () => {
  const { mem, task } = await makeMemTask()
  expect(formatWakePrompt(task, { kind: "gate-approved", target: "plan" })).toContain(
    "was approved in the QualityLayer App",
  )
  expect(formatWakePrompt(task, { kind: "gate-approved", target: "plan" })).toContain(
    `qualitylayer next --task ${task.slug} --json`,
  )
  expect(formatWakePrompt(task, { kind: "gate-changes", target: "verify" as "final" })).toContain(
    "Changes were requested",
  )
  expect(
    formatWakePrompt(task, { kind: "answers-ready", batchId: "b1", questionIds: ["q1"] }),
  ).toContain("--batch b1")
  expect(
    formatWakePrompt(task, {
      kind: "feedback-batch",
      commentIds: ["c1", "c2"],
      step: "verify",
      count: 2,
      summary: "Admin queue",
    }),
  ).toContain("never spawn parallel sessions on main")
  expect(formatWakePrompt(task, { kind: "need-resolved", needFor: "T1" })).toContain("T1")
  expect(
    formatWakePrompt(task, {
      kind: "jira-sync",
      ticketKey: "OMA-412",
      ticketUrl: "https://acme.atlassian.net/browse/OMA-412",
      summary: "Done",
    }),
  ).toContain("OMA-412")

  const first = await enqueuePendingWake(mem.ctx, task, {
    kind: "gate-approved",
    target: "plan",
    remark: "Ship it",
  })
  expect((await readPendingWakes(mem.ctx, task)).map((w) => w.id)).toEqual([first.id])
  const consumed = await consumePendingWakes(mem.ctx, task, "hook-stop:test")
  expect(consumed).toHaveLength(1)
  expect(consumed[0]?.consumedBy).toBe("hook-stop:test")
  expect(await readPendingWakes(mem.ctx, task)).toEqual([])
})

test("gate open plan auto-approves cleanly in verify-only mode", async () => {
  const { mem, task } = await makeMemTask("verify-only")
  const planPath = join(task.dir, "01-plan.md")
  await mem.fs.writeFile(planPath, replaceBody(await mem.fs.readFile(planPath), TASK_PLAN))
  await mem.fs.writeFile(join(task.dir, "agents", "01-plan.md"), TASK_PLAN_AGENTS)
  const opened = await open(mem.ctx, task, "01-plan.md")
  expect(opened.ok).toBe(true)
  if (opened.ok) {
    expect(opened.data.autoApproved).toBe(true)
    expect(opened.data.gateMode).toBe("verify-only")
    expect(opened.data.then_do).toBe("qualitylayer build start")
  }
})

async function blockedByQuestions(env?: Record<string, string>, approvesInChat = false) {
  const made = await makeMemTask("verify-only")
  const { mem } = made
  const task = approvesInChat ? { ...made.task, approvals: "terminal" as const } : made.task
  if (approvesInChat) await patchReadme(mem.ctx, task, { approvals: "terminal" })
  const ctx =
    env === undefined
      ? mem.ctx
      : {
          ...mem.ctx,
          env: { ...mem.ctx.env, get: (name: string) => env[name] ?? mem.ctx.env.get(name) },
        }
  const planPath = join(task.dir, "01-plan.md")
  await mem.fs.writeFile(planPath, replaceBody(await mem.fs.readFile(planPath), TASK_PLAN))
  await mem.fs.writeFile(join(task.dir, "agents", "01-plan.md"), TASK_PLAN_AGENTS)
  const asked = await askBatch(ctx, task, {
    id: "b1",
    title: "Scope",
    questions: [
      {
        id: "s1",
        question: "Ship daily?",
        choices: ["Daily", "Weekly"],
        recommended: 0,
        points: [],
      },
    ],
  })
  expect(asked.ok).toBe(true)
  const opened = await open(ctx, task, "01-plan.md")
  if (!opened.ok) throw new Error(opened.error.message)
  return opened.data
}

test("an auto-approval blocked by the person's questions waits for their answers, in the App or outside it", async () => {
  const outside = await blockedByQuestions()
  expect(outside.autoApproved).toBeUndefined()
  expect(outside.message).toContain("Auto-approval waits for the person")
  expect(outside.wait).toBe("qualitylayer question poll --wait")
  expect(outside.then_do).toBe("qualitylayer question poll --wait --json")
  // Questions answered in the App still need the wait when only approvals happen in the chat.
  const approvesInChat = await blockedByQuestions(undefined, true)
  expect(approvesInChat.wait).toBe("qualitylayer question poll --wait")
  const inApp = await blockedByQuestions({ QUALITYLAYER_RUN: "run-1" })
  expect(inApp.wait).toBeUndefined()
  expect(inApp.then_do).toContain("End your turn while the person answers")
  expect(inApp.then_do).not.toContain("gate open plan")
})

test("a blocked auto-approval names the blocker and the command that approves, never the person", async () => {
  const { mem, task } = await makeMemTask("verify-only")
  const planPath = join(task.dir, "01-plan.md")
  await mem.fs.writeFile(planPath, replaceBody(await mem.fs.readFile(planPath), TASK_PLAN))
  await mem.fs.writeFile(join(task.dir, "agents", "01-plan.md"), TASK_PLAN_AGENTS)
  const asked = await askBatch(mem.ctx, task, {
    id: "b1",
    title: "Scope",
    questions: [
      {
        id: "s1",
        question: "Ship daily?",
        choices: ["Daily", "Weekly"],
        recommended: 0,
        points: [],
      },
    ],
  })
  expect(asked.ok).toBe(true)
  const opened = await open(mem.ctx, task, "01-plan.md")
  if (!opened.ok) throw new Error(opened.error.message)
  expect(opened.data.autoApproved).toBeUndefined()
  expect(opened.data.message).toContain("Answer the open Plan questions")
  expect(opened.data.message).toContain("`qualitylayer gate open plan` again to auto-approve")
  expect(opened.data.message).not.toContain("ready for the person")
  // The person's answers are the blocker: the move is their wait, not the gate again.
  expect(opened.data.then_do).toBe("qualitylayer question poll --wait --json")
  const { state } = await moveStateOf(mem.ctx, task)
  expect(messageOf(task, state, "verify-only")).toContain("run it again to auto-approve")
  expect(messageOf(task, state, "two-gates")).toContain("wait for the person to approve")
})

test("a pending unlocked Plan gate asks for approval under every cadence", () => {
  const task = {
    slug: "demo",
    stage: "plan",
    archived: false,
    helpers: [],
    action: "review",
    gate: { target: "01-plan.md", decision: "pending" },
    gateMode: "verify-only",
    session: null,
    live: null,
  } as unknown as AttentionTaskInput
  expect(resolveTaskAttention(task, 5000)?.kind).toBe("plan-approval")
})

test("resolveTaskAttention enforces strict priority and flags autonomous Verify like Verify only", () => {
  const base = {
    slug: "demo",
    stage: "implement",
    archived: false,
    helpers: [],
    action: null,
    gate: null,
    session: { agent: "claude-code", state: "working", since: 1000, heartbeat: 1000 },
    live: null,
  } as unknown as AttentionTaskInput
  expect(resolveTaskAttention({ ...base, startupPrompt: "trust" }, 5000)?.kind).toBe(
    "startup-prompt",
  )
  expect(
    resolveTaskAttention(
      {
        ...base,
        live: {
          progress: null,
          refusal: null,
          question: null,
          signals: {
            agent: "claude-code",
            hook: { at: 4000, event: "PermissionRequest", words: "bun test" },
            tool: { at: 4000, words: "Running bun test" },
            transcript: null,
            cli: null,
            question: null,
            process: "alive",
            end: { at: 4000, kind: "permission" },
            agents: [],
          },
          needs: [],
        },
      },
      5000,
    )?.target,
  ).toEqual({ surface: "terminal" })
  expect(
    resolveTaskAttention(
      { ...base, stage: "verify", verifyMode: "yours", gateMode: "two-gates" },
      5000,
    )?.kind,
  ).toBe("verify-approval")
  // Autonomous flags the final review exactly as Verify only does.
  expect(
    resolveTaskAttention(
      { ...base, stage: "verify", verifyMode: "yours", gateMode: "autonomous" },
      5000,
    )?.kind,
  ).toBe("verify-approval")
  // Open need during Implement opens the need there, not at the future Verify step.
  expect(
    resolveTaskAttention(
      {
        ...base,
        stage: "implement",
        live: {
          progress: null,
          refusal: null,
          question: null,
          signals: null,
          needs: [{ for: "T1", what: "API key", state: "open", waiting: 1000 }],
        } as unknown as AttentionTaskInput["live"],
      },
      5000,
    )?.target,
  ).toEqual({ surface: "need", step: "implement" })
  // Failed fresh-build launch (count === 0) surfaces Start build rather than Wake agent.
  expect(
    resolveTaskAttention(
      {
        ...base,
        stage: "implement",
        action: "implement",
        pendingWake: { count: 0, since: 1000, trigger: "gate-approved", error: "Launch failed" },
      },
      25_000,
    )?.kind,
  ).toBe("build-start")
})

test("postVerifyFeedback batches pins, reopens Verify, and enqueues one single-session wake", async () => {
  const { mem, repo, task } = await makeMemTask()
  await patchReadme(mem.ctx, task, { stage: "verify" })
  await appendEvent(mem.ctx, task, { event: "verify_result", passed: true, iteration: 1 })
  const res = await postVerifyFeedback(mem.ctx, `${repo.id}~${task.slug}`, {
    annotations: [
      { screen: "Admin queue", x: 40, y: 60, note: "Align severity badge", round: 1 },
      { screen: "Admin queue", x: 80, y: 20, note: "Highlight aged count", round: 1 },
    ],
    note: "Keep everything on this branch",
  })
  expect(res.ok).toBe(true)
  if (res.ok) {
    const data = res.data as { count: number; commentIds: string[] }
    expect(data.count).toBe(3)
    expect(data.commentIds).toHaveLength(3)
  }
  const wakes = await readPendingWakes(mem.ctx, task)
  expect(wakes).toHaveLength(1)
  expect(wakes[0]?.trigger.kind).toBe("feedback-batch")
})
