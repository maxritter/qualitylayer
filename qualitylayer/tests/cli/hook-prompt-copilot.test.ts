// Copilot reads a prompt hook's output as JSON only and drops plain text. The prompt hook it runs
// from its own hook file therefore answers with one `additionalContext` holding every line the hook
// would print, while the other agents keep their plain lines.

import { expect, test } from "bun:test"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { boundSlug, keyOf } from "../../src/core/task/binding.ts"
import { realCtx } from "../../src/ctx.ts"
import { writePlanBody } from "../helpers/scriptedAgent.ts"
import { TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

test("Copilot in the person's own terminal goes on when it stops mid-build", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  try {
    await Bun.write(
      join(repo.home, ".qualitylayer", "config.json"),
      JSON.stringify({ gateMode: "autonomous", answers: "terminal", approvals: "terminal" }),
    )
    const session = "0b2c3d4e-1111-4222-8333-444455557777"
    // Copilot names the session to the commands it runs; a hook has it in its payload alone.
    const pane = { COPILOT_CLI: "1", TERM_SESSION_ID: "w0t0p0:pane-1" }
    const shell = { env: { ...pane, COPILOT_AGENT_SESSION_ID: session } }
    const hook = (args: string[], payload: object) =>
      repo.run(["hook", ...args, "--agent", "copilot"], {
        env: pane,
        input: JSON.stringify({ sessionId: session, cwd: repo.repo, ...payload }),
      })
    await hook(["prompt", "userPromptSubmitted"], { prompt: "Build this with QualityLayer" })
    const started = await repo.run(["task", "start", "Count lines", "--json"], shell)
    await writePlanBody(repo.repo, String(started.json.task), TASK_PLAN, TASK_PLAN_AGENTS)
    expect((await repo.run(["gate", "open", "plan", "--json"], shell)).code).toBe(0)
    expect((await repo.run(["build", "start", "--json"], shell)).code).toBe(0)
    const stop = await hook(["live", "agentStop"], { stopReason: "end_turn" })
    expect(JSON.parse(stop.stdout)).toMatchObject({ decision: "block" })
  } finally {
    repo.cleanup()
  }
})

test("a terminal-started Copilot session's hooks find the task its commands bound under the pane", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  try {
    // Before 1.0.29 Copilot gives its shell commands no session id: the task is bound under the terminal pane.
    const pane = { COPILOT_CLI: "1", TERM_SESSION_ID: "w0t0p0:pane-1" }
    const started = await repo.run(["task", "start", "Count lines"], { env: pane })
    const slug = String(started.json.task).split("~").at(-1) as string
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const project = await resolveRepo(ctx)
    if (!project.ok) throw new Error("fixture project missing")
    const session = "0b2c3d4e-1111-4222-8333-444455556666"
    expect(boundSlug(ctx, project.data.id, keyOf(session))).toBeNull()

    // Its hook, run in the same pane, carries the id: the session now finds that task.
    await repo.run(["hook", "prompt", "--agent", "copilot"], {
      input: JSON.stringify({
        sessionId: session,
        timestamp: Date.now(),
        cwd: repo.repo,
        prompt: "go on",
      }),
      env: pane,
    })
    expect(boundSlug(ctx, project.data.id, keyOf(session))).toBe(slug)

    // Another pane's session is not given this task.
    const other = "0b2c3d4e-1111-4222-8333-777788889999"
    await repo.run(["hook", "prompt", "--agent", "copilot"], {
      input: JSON.stringify({
        sessionId: other,
        timestamp: Date.now(),
        cwd: repo.repo,
        prompt: "hi",
      }),
      env: { COPILOT_CLI: "1", TERM_SESSION_ID: "w0t0p1:pane-2" },
    })
    expect(boundSlug(ctx, project.data.id, keyOf(other))).toBeNull()
  } finally {
    repo.cleanup()
  }
})

test("the prompt hook gives Copilot its lines as additionalContext and other agents plain text", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  try {
    const prompt = "Using QualityLayer, plan a small change to the readme"
    const payload = (sessionId: string) =>
      JSON.stringify({
        sessionId,
        timestamp: Date.now(),
        cwd: repo.repo,
        prompt,
      })
    const copilot = await repo.run(["hook", "prompt", "--agent", "copilot"], {
      input: payload("copilot-session"),
      env: { COPILOT_CLI: "1" },
    })
    expect(copilot.code).toBe(0)
    const lines = copilot.stdout.trim().split("\n")
    expect(lines).toHaveLength(1)
    const answer = JSON.parse(lines[0] as string) as { additionalContext?: unknown }
    expect(typeof answer.additionalContext).toBe("string")
    expect(String(answer.additionalContext)).toContain("QualityLayer")

    const grok = await repo.run(["hook", "prompt", "--agent", "grok"], {
      input: payload("grok-session"),
      env: { GROK_SESSION_ID: "grok-session" },
    })
    expect(grok.code).toBe(0)
    expect(grok.stdout.trim()).toBe(String(answer.additionalContext).trim())
  } finally {
    repo.cleanup()
  }
})
