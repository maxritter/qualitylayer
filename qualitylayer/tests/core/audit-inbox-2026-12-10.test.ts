import { afterEach, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { questionCmd } from "../../src/cli/commands/question.ts"
import { requireTask } from "../../src/cli/commands/shared.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { parseDoc } from "../../src/core/docs/frontmatter.ts"
import * as gate from "../../src/core/gate/gate.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import {
  deliverPendingHookWakes,
  enqueuePendingWake,
  readPendingWakes,
} from "../../src/core/run/pending-wake.ts"
import { answerBatch, askBatch } from "../../src/core/task/question-batch.ts"
import { createTask, patchReadme } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const cleanupRepos: TmpRepo[] = []

afterEach(() => {
  while (cleanupRepos.length > 0) cleanupRepos.pop()?.cleanup()
})

async function realTaskRepo(extraEnv: Record<string, string> = {}) {
  const repo = await tmpRepo({ licence: "none" })
  cleanupRepos.push(repo)
  const ctx = realCtx({
    cwd: repo.repo,
    env: {
      ...repo.env,
      QUALITYLAYER_NO_COCKPIT: "1",
      CLAUDE_CODE_SESSION_ID: "inbox-2026-12-10-session",
      ...extraEnv,
    },
  })
  const resolved = await resolveRepo(ctx)
  if (!resolved.ok) throw new Error(resolved.error.message)
  const task = await createTask(ctx, resolved.data, "Verify inbox 2026-12-10 fixes", {
    type: "feature",
    answers: "app",
  })
  await patchReadme(ctx, task, { answers: "app", approvals: "app" })
  return { repo, ctx, task }
}

describe("1. task start template preserves YAML front matter", () => {
  test("writing template verbatim to 01-plan.md preserves task identity for requireTask and question ask --batch", async () => {
    const mem = memCtx({
      env: {
        HOME: "/home/test",
        CLAUDE_CODE_SESSION_ID: "template-fm-session",
        QUALITYLAYER_NO_COCKPIT: "1",
      },
    })
    const started = await startTaskCmd(mem.ctx, [
      "Add CSV export for audit logs",
      "--type",
      "feature",
      "--app",
    ])
    expect(started.ok).toBe(true)
    if (!started.ok) return
    const data = started.data as { document?: string; template?: string; task?: string }
    expect(typeof data.document).toBe("string")
    expect(typeof data.template).toBe("string")
    expect(data.template?.startsWith("---\n")).toBe(true)

    const parsedTemplate = parseDoc(data.template as string)
    expect(parsedTemplate.frontmatter).not.toBeNull()
    expect(parsedTemplate.frontmatter?.layout).toBe("factory-v1")
    expect(parsedTemplate.frontmatter?.factory_id).toBe("ql/standard")
    expect(parsedTemplate.frontmatter?.factory_run_id).toMatch(/^run-/)
    expect(parsedTemplate.frontmatter?.stage).toBe("plan")

    // Overwrite 01-plan.md verbatim with template (simulating an agent using template directly).
    await mem.ctx.fs.writeFile(data.document as string, data.template as string)

    const found = await requireTask(mem.ctx)
    expect(found.ok).toBe(true)
    if (found.ok) expect(found.data.slug).toBe(String(data.task))

    const asked = await questionCmd(mem.ctx, [
      "ask",
      "--batch",
      JSON.stringify({
        id: "b1",
        questions: [
          {
            id: "q1",
            question: "Delimiter?",
            choices: ["Comma", "Tab"],
            recommended: 0,
            points: [1],
          },
        ],
      }),
    ])
    expect(asked.ok).toBe(true)
  })
})

describe("2A. pending-wake deduplication for batch answers", () => {
  test("enqueuePendingWake and deliverPendingHookWakes collapse multiple answers for the same batch into one notice", async () => {
    const mem = memCtx({ env: { HOME: "/home/test" } })
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error(repo.error.message)
    const task = await createTask(mem.ctx, repo.data, "Deduplicate batch wakes", {
      type: "feature",
    })

    const w1 = await enqueuePendingWake(mem.ctx, task, {
      kind: "answers-ready",
      batchId: "b1",
      questionIds: ["q1"],
    })
    const w2 = await enqueuePendingWake(mem.ctx, task, {
      kind: "answers-ready",
      batchId: "b1",
      questionIds: ["q2"],
    })
    const w3 = await enqueuePendingWake(mem.ctx, task, {
      kind: "answers-ready",
      batchId: "b1",
      questionIds: ["q3"],
    })

    expect(w2.id).toBe(w1.id)
    expect(w3.id).toBe(w1.id)
    const pending = await readPendingWakes(mem.ctx, task)
    expect(pending).toHaveLength(1)
    expect(pending[0]?.trigger).toEqual({
      kind: "answers-ready",
      batchId: "b1",
      questionIds: ["q1", "q2", "q3"],
    })

    const delivered = await deliverPendingHookWakes(mem.ctx, task, "hook-prompt:test")
    expect(delivered).not.toBeNull()
    expect(delivered?.split("\n")).toHaveLength(1)
    expect(delivered).toContain("qualitylayer question poll --batch b1 --json")
  })
})

describe("2B. event-driven wait for batch answers and gates", () => {
  test("question poll --batch --wait wakes when all batch answers are saved", async () => {
    const { ctx, task } = await realTaskRepo()
    const asked = await askBatch(ctx, task, {
      id: "b1",
      questions: [
        { id: "q1", question: "First?", choices: ["A", "B"], recommended: 0, points: [1] },
        { id: "q2", question: "Second?", choices: ["C", "D"], recommended: 0, points: [2] },
      ],
    })
    expect(asked.ok).toBe(true)

    // Save first answer immediately, then second answer after 80ms; wait should only unblock once all answers land.
    await answerBatch(ctx, task, { batch: "b1", id: "q1", choice: 0 })
    let pendingWrite: Promise<unknown> = Promise.resolve()
    const timer = setTimeout(() => {
      pendingWrite = answerBatch(ctx, task, { batch: "b1", id: "q2", choice: 0 })
    }, 80)

    const polled = await questionCmd(ctx, [
      "poll",
      "--batch",
      "b1",
      "--wait",
      "--wait-seconds",
      "5",
    ])
    clearTimeout(timer)
    await pendingWrite

    expect(polled.ok).toBe(true)
    if (polled.ok) {
      const data = polled.data as {
        waiting?: boolean
        answered_meanwhile?: { id: string; choice?: string }[]
      }
      expect(data.waiting).toBeUndefined()
      expect(data.answered_meanwhile?.map((a) => a.id)).toEqual(["q1", "q2"])
    }
  })

  test("question poll --batch --wait returns waiting:true with re-wait instruction on timeout", async () => {
    const { ctx, task } = await realTaskRepo({ QUALITYLAYER_WAIT_SLICE_MS: "120" })
    const asked = await askBatch(ctx, task, {
      id: "b-timeout",
      questions: [
        { id: "q1", question: "Still open?", choices: ["Yes", "No"], recommended: 0, points: [1] },
      ],
    })
    expect(asked.ok).toBe(true)

    const polled = await questionCmd(ctx, ["poll", "--batch", "b-timeout", "--wait"])
    expect(polled.ok).toBe(true)
    if (polled.ok) {
      const data = polled.data as { waiting?: boolean; then_do?: string }
      expect(data.waiting).toBe(true)
      expect(data.then_do).toContain("qualitylayer question poll --batch b-timeout --wait --json")
    }
  })

  test("gate wait wakes when gate.json transitions to approved or changes, and returns waiting:true on timeout", async () => {
    const { ctx, task } = await realTaskRepo({ QUALITYLAYER_WAIT_SLICE_MS: "120" })
    const planPath = join(task.dir, "01-plan.md")
    await ctx.fs.writeFile(planPath, replaceBody(await ctx.fs.readFile(planPath), TASK_PLAN))
    await ctx.fs.writeFile(join(task.dir, "agents", "01-plan.md"), TASK_PLAN_AGENTS)

    const opened = await gate.open(ctx, task, "01-plan.md")
    expect(opened.ok).toBe(true)
    if (!opened.ok) return

    // 1. Short timeout returns waiting:true + status:"waiting" with re-wait guidance.
    const timedOut = await gateCmd(ctx, ["wait"])
    expect(timedOut.ok).toBe(true)
    if (timedOut.ok) {
      const data = timedOut.data as { status?: string; waiting?: boolean; then_do?: string }
      expect(data.status).toBe("waiting")
      expect(data.waiting).toBe(true)
      expect(data.then_do).toContain("qualitylayer gate wait --json")
    }

    // 2. An approved decision wakes the wait.
    let pendingWrite: Promise<unknown> = Promise.resolve()
    const timer = setTimeout(() => {
      pendingWrite = gate.saveDecision(ctx, task, "approved", {
        by: "cockpit",
        gateId: opened.data.gateId,
      })
    }, 80)

    const waited = await gateCmd(ctx, ["wait", "--wait-seconds", "5"])
    clearTimeout(timer)
    await pendingWrite

    expect(waited.ok).toBe(true)
    if (waited.ok) {
      const data = waited.data as {
        decision?: string
        target?: string
        stop?: string
        then_do?: string
      }
      expect(data.decision).toBe("approved")
      expect(data.target).toBe("01-plan.md")
      // The wait applies the saved approval itself, so its reply is the Implement stop.
      expect(data.stop).toBe("implement")
      expect(data.then_do).toContain(`qualitylayer build start --task ${task.slug}`)
    }
  })

  test("gate wait wakes when gate.json transitions to changes", async () => {
    const { ctx, task } = await realTaskRepo()
    const planPath = join(task.dir, "01-plan.md")
    await ctx.fs.writeFile(planPath, replaceBody(await ctx.fs.readFile(planPath), TASK_PLAN))
    await ctx.fs.writeFile(join(task.dir, "agents", "01-plan.md"), TASK_PLAN_AGENTS)

    const opened = await gate.open(ctx, task, "01-plan.md")
    expect(opened.ok).toBe(true)
    if (!opened.ok) return

    let pendingWrite: Promise<unknown> = Promise.resolve()
    const timer = setTimeout(() => {
      pendingWrite = gate.saveDecision(ctx, task, "changes", {
        by: "cockpit",
        gateId: opened.data.gateId,
        remark: "Clarify rollback",
      })
    }, 80)

    const waited = await gateCmd(ctx, ["wait", "--wait-seconds", "5"])
    clearTimeout(timer)
    await pendingWrite

    expect(waited.ok).toBe(true)
    if (waited.ok) {
      const data = waited.data as { decision?: string; then_do?: string }
      expect(data.decision).toBe("changes")
      expect(data.then_do).toContain("qualitylayer comments list --json")
    }
  })

  test("outside-App vs managed-App askBatchCmd and openGateCmd emit accurate wait and then guidance", async () => {
    const setup = async (managed: boolean): Promise<{ ctx: Ctx }> => {
      const mem = memCtx({
        env: {
          HOME: "/home/test",
          CLAUDE_CODE_SESSION_ID: managed ? "managed-s" : "external-s",
          QUALITYLAYER_NO_COCKPIT: "1",
          ...(managed ? { QUALITYLAYER_RUN: "run-123" } : {}),
        },
      })
      const repo = await resolveRepo(mem.ctx)
      if (!repo.ok) throw new Error(repo.error.message)
      const task = await createTask(mem.ctx, repo.data, "Check session guidance", {
        type: "feature",
        answers: "app",
      })
      await patchReadme(mem.ctx, task, { answers: "app", approvals: "app" })
      const planPath = join(task.dir, "01-plan.md")
      await mem.ctx.fs.writeFile(
        planPath,
        replaceBody(await mem.ctx.fs.readFile(planPath), TASK_PLAN),
      )
      await mem.ctx.fs.writeFile(join(task.dir, "agents", "01-plan.md"), TASK_PLAN_AGENTS)
      return { ctx: mem.ctx }
    }

    // Outside-App session
    const external = await setup(false)
    const extBatch = await questionCmd(external.ctx, [
      "ask",
      "--batch",
      JSON.stringify({
        id: "b-ext",
        questions: [
          { id: "q1", question: "Pick?", choices: ["A", "B"], recommended: 0, points: [1] },
        ],
      }),
    ])
    expect(extBatch.ok).toBe(true)
    if (extBatch.ok) {
      const data = extBatch.data as { wait?: string; then_do?: string }
      expect(data.wait).toBe("qualitylayer question poll --batch b-ext --wait")
      expect(data.then_do).toContain("qualitylayer question poll --batch b-ext --wait --json")
      expect(data.then_do).not.toContain("end your turn so the App wakes you")
    }
    const extGate = await gateCmd(external.ctx, ["open", "plan"])
    expect(extGate.ok).toBe(true)
    if (extGate.ok) {
      const data = extGate.data as { wait?: string; then_do?: string; message?: string }
      expect(data.wait).toBe("qualitylayer gate wait")
      expect(data.then_do).toBe("qualitylayer gate wait")
      expect(data.message).toContain("qualitylayer gate wait --json")
    }

    // Managed App session
    const managed = await setup(true)
    const manBatch = await questionCmd(managed.ctx, [
      "ask",
      "--batch",
      JSON.stringify({
        id: "b-man",
        questions: [
          { id: "q1", question: "Pick?", choices: ["A", "B"], recommended: 0, points: [1] },
        ],
      }),
    ])
    expect(manBatch.ok).toBe(true)
    if (manBatch.ok) {
      const data = manBatch.data as { wait?: string; then_do?: string }
      expect(data.wait).toBe("qualitylayer question poll --batch b-man")
      expect(data.then_do).toContain("end your turn so the App wakes you")
    }
    const manGate = await gateCmd(managed.ctx, ["open", "plan"])
    expect(manGate.ok).toBe(true)
    if (manGate.ok) {
      const data = manGate.data as { wait?: string; then_do?: string }
      // The App wakes its own session: no wait command for it to run.
      expect(data.wait).toBeUndefined()
      expect(data.then_do).not.toContain("qualitylayer gate wait")
    }
  })
})
