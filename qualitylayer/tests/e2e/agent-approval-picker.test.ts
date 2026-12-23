// Approvals in the agent: an open gate's `chat_review` entry approves from the agent's native
// picker whether sent straight from `gate open`'s `chat_review`/`chat_questions` or wrapped in
// `question ask`, while an unrelated picker question still records nothing.

import { beforeAll, expect, test } from "bun:test"
import { type ChatQuestion, readGate } from "../../src/core/gate/gate.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { archiveInApp } from "../helpers/archiveInApp.ts"
import { walkTaskTo } from "../helpers/taskWalk.ts"
import { terminalSession } from "../helpers/terminal-session.ts"
import { ensureBuilt } from "../helpers/tmpRepo.ts"

beforeAll(ensureBuilt)

type Call = { questions: { id?: string; question: string; options: { label: string }[] }[] }

for (const agent of ["claude-code", "codex", "pi"] as const)
  test(`${agent}: an unrelated picker records nothing; both direct chat_review and question ask approve`, async () => {
    const f = await terminalSession(agent)
    const { repo, ctx } = f
    try {
      const settled = await repo.run(["settings", "set", "answers", "terminal"])
      expect(settled.json.ok, settled.stdout).toBe(true)
      expect((await repo.run(["settings", "set", "approvals", "terminal"])).json.ok).toBe(true)
      const walked = await walkTaskTo(repo, "Add a version flag", "plan-gate")
      const found = await resolveRepo(ctx)
      if (!found.ok) throw new Error(found.error.message)
      const gate = async (slug: string) => {
        const task = await loadTask(ctx, found.data, slug)
        if (!task) throw new Error("task missing")
        return readGate(ctx, task)
      }
      const approval = (walked.reply.chat_review as ChatQuestion[]).at(-1) as ChatQuestion
      expect(approval.question).toBe("Approve the Plan?")

      // An unrelated picker question never matches the open gate's chat_review: records nothing.
      const unrelated: Call = {
        questions: [
          {
            question: "Should we move on?",
            options: [{ label: "Approve Plan" }, { label: "Wait" }],
          },
        ],
      }
      await f.picker(unrelated, "Approve Plan", "pick-unrelated")
      expect((await gate(walked.slug))?.decision).toBe("pending")

      // Presenting `gate open`'s `chat_review` directly without an extra `question ask` approves.
      const direct: Call = {
        questions: [
          {
            ...(agent === "claude-code" ? {} : { id: approval.id }),
            question: approval.question,
            options: approval.choices.map((choice) => ({ label: choice.label })),
          },
        ],
      }
      await f.picker(direct, "Approve Plan", "pick-direct")
      expect((await gate(walked.slug))?.decision).toBe("approved")

      // Wrapping `chat_review` in `question ask` also approves on a fresh task.
      await archiveInApp(repo, walked.slug)
      const second = await walkTaskTo(repo, "Add a help flag", "plan-gate")
      const secondApproval = (second.reply.chat_review as ChatQuestion[]).at(-1) as ChatQuestion
      const sent = await repo.run(["question", "ask", JSON.stringify(secondApproval)])
      expect(sent.json.ok, sent.stdout).toBe(true)
      const call = (sent.json.chat_questions as { calls?: Call[] } | undefined)?.calls?.[0]
      if (!call) throw new Error(`no picker call in ${sent.stdout.slice(0, 600)}`)
      const label = call.questions[0]?.options.find((o) =>
        o.label.startsWith("Approve Plan"),
      )?.label
      if (!label) throw new Error(JSON.stringify(call))
      await f.picker(call, label, "pick-sent")
      expect((await gate(second.slug))?.decision).toBe("approved")
    } finally {
      await repo.cleanup()
    }
  }, 120_000)
