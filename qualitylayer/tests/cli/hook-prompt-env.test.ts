// An App-started agent knows its task from QUALITYLAYER_TASK (the slug the App's spawn sets), not from
// a session file. The prompt hook, run as the agent runs it, keeps the person's message for that task:
// verified for ordinary words, pending for an approval that recorded nothing (the next check proves
// it against the agent's own record), and either way the proof reads it.

import { expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { lastPrompt, responseAsked } from "../../src/core/task/prompts.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

test("the prompt hook run with QUALITYLAYER_TASK and the agent's session keeps the message for that task", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  try {
    const session = "app-started-session"
    repo.env.CLAUDE_CODE_SESSION_ID = session
    const started = await repo.run(["task", "start", "Env route"], {})
    const slug = String(started.json.task).split("~").at(-1) as string
    const ctx = realCtx({ env: { ...repo.env, QUALITYLAYER_TASK: slug }, cwd: repo.repo })
    const project = await resolveRepo(ctx)
    if (!project.ok) throw new Error("fixture project missing")
    const task = await loadTask(ctx, project.data, slug)
    if (!task) throw new Error("fixture task missing")
    const file = join(
      repo.home,
      ".claude",
      "projects",
      repo.repo.replace(/[^a-zA-Z0-9]/g, "-"),
      `${session}.jsonl`,
    )
    const type = async (words: string) => {
      await mkdir(dirname(file), { recursive: true })
      await writeFile(
        file,
        `${JSON.stringify({ type: "user", sessionId: session, timestamp: new Date().toISOString(), origin: { kind: "human" }, message: { role: "user", content: words } })}\n`,
      )
      await repo.run(["hook", "prompt"], {
        input: JSON.stringify({
          hook_event_name: "UserPromptSubmit",
          session_id: session,
          cwd: repo.repo,
          prompt: words,
          permission_mode: "default",
        }),
        env: { QUALITYLAYER_AGENT: "claude-code", QUALITYLAYER_TASK: slug },
      })
    }
    await type("use the simple layout")
    expect(existsSync(join(task.runtimeDir, `prompt-${session}.json`))).toBe(true)
    expect(await lastPrompt(ctx, task, session)).toBe("use the simple layout")
    // An approval that settled nothing is kept pending; the proof still reads it from the agent's record.
    await type("1. Approve")
    expect(existsSync(join(task.runtimeDir, `pending-prompt-${session}.json`))).toBe(true)
    expect(await lastPrompt(ctx, task, session)).toBe("1. Approve")
    expect(await responseAsked(ctx, task, session, "1. Approve")).toBe(true)
  } finally {
    repo.cleanup()
  }
})
