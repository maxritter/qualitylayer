import { expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { askQuestion } from "../../src/core/task/question.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import type { TaskDetail } from "../../src/server/api.ts"
import { statusOf } from "../../src/ui/live-status.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

test("a server starting and restarting beside a live Codex ask reads disk signals, never a session end", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  let server: Awaited<ReturnType<typeof startCockpit>> | null = null
  try {
    const made = await repo.run(["task", "start", "Teams integration"], {})
    const ctx = realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })
    const ref = await resolveRepo(ctx)
    if (!ref.ok) throw new Error("no repo")
    const task = await loadTask(ctx, ref.data, made.json.task as string)
    if (task === null) throw new Error("no task")
    const now = Date.now()
    await ctx.fs.writeFile(
      join(task.runtimeDir, "session.json"),
      JSON.stringify({
        agent: "codex",
        phase: "plan",
        state: "busy",
        heartbeat: now - 90_000,
        since: now - 120_000,
        checkout: repo.repo,
      }),
    )
    await ctx.fs.mkdir(join(task.runtimeDir, "live", "codex-key"))
    await ctx.fs.writeFile(
      join(task.runtimeDir, "live/owner.json"),
      JSON.stringify({ key: "codex-key", at: now - 90_000 }),
    )
    await ctx.fs.writeFile(
      join(task.runtimeDir, "live/codex-key/process.json"),
      JSON.stringify({ pid: process.pid, agent: "codex", transcript: null }),
    )
    await ctx.fs.writeFile(
      join(task.runtimeDir, "live/codex-key/hook.json"),
      JSON.stringify({
        at: now - 7_000,
        event: "PostToolUse",
        agent: "codex",
        words: "Read the Teams code",
      }),
    )
    await askQuestion(ctx, task, {
      id: "q2",
      question: "How should companies get Teams?",
      choices: ["Pilot", "Store"],
    })
    await ctx.fs.writeFile(
      join(task.runtimeDir, "question-heartbeat"),
      JSON.stringify({ at: now, id: "q2", pid: process.pid, waiting: true }),
    )
    for (let restart = 0; restart < 2; restart++) {
      server = await startCockpit(repo)
      const id = encodeURIComponent(`${ref.data.id}~${task.slug}`)
      const detail = (await server.json(`/api/tasks/${id}`)).task as TaskDetail
      expect(detail.live?.signals?.process).toBe("alive")
      expect(detail.live?.signals?.ask?.alive).toBe(true)
      expect(statusOf(detail).state).toBe("needs-you")
      expect(statusOf(detail).liveness.state).toBe("working")
      expect(detail.questionWait?.waiting).toBe(true)
      await server.stop()
      server = null
    }
    server = await startCockpit(repo)
    const id = encodeURIComponent(`${ref.data.id}~${task.slug}`)
    const answered = await server.json(`/api/tasks/${id}/question/answer`, {
      method: "POST",
      body: JSON.stringify({ id: "q2", choice: 0 }),
    })
    expect(answered.ok).toBe(true)
    await ctx.fs.writeFile(
      join(task.dir, "01-plan.md"),
      `${await ctx.fs.readFile(join(task.dir, "01-plan.md"))}\n## Done means\n\n### 1. Company connection works\n\n### 2. A new point\n`,
    )
    await server.stop()
    server = await startCockpit(repo)
    const resumed = (await server.json(`/api/tasks/${id}`)).task as TaskDetail
    expect(resumed.answeredQuestions?.find((q) => q.id === "q2")?.choice).toBe("Pilot")
    // The Plan's Decided with you lists the answer, one row per answer between its markers; the
    // page reads its rows from the answered questions above (`parts.plan.decided` is the table an
    // older Plan kept).
    const decided = (await ctx.fs.readFile(join(task.dir, "01-plan.md"))).match(
      /<!-- ql:decided-by-you -->\n([\s\S]*?)<!-- \/ql:decided-by-you -->/,
    )?.[1]
    expect(decided).toContain("How should companies get Teams? — Pilot")
  } finally {
    await server?.kill()
    repo.cleanup()
  }
})
