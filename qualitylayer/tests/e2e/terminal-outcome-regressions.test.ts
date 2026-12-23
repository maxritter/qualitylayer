import { expect, test } from "bun:test"
import { resolveRepo } from "../../src/core/paths.ts"
import { createRun, readRun, updateRun } from "../../src/core/run/registry.ts"
import { setArchived } from "../../src/core/task/archive.ts"
import { answeredQuestions } from "../../src/core/task/question.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { summarizeRun } from "../../src/server/runs.ts"
import { runLiveNoticeOf } from "../../src/ui/live-notify.ts"
import { terminalSession } from "../helpers/terminal-session.ts"

// Side by side where a CLI call takes a fraction of a second. On a Windows runner a call takes
// seconds (`next start` 12 to 38 s with seven of these at once), and the tests follow each other.
const place = process.platform === "win32" ? test : test.concurrent

place("Terminal creation and batch polls keep native questions available", async () => {
  const f = await terminalSession("codex")
  try {
    const started = await f.repo.run(["task", "start", "Terminal reply boundaries", "--terminal"])
    expect(started.json.ok).toBe(true)
    console.log(JSON.stringify({ step: "created", message: started.json.message }))
    expect(String(started.json.message)).toContain("ask its questions in this session")
    const asked = await f.repo.run([
      "question",
      "ask",
      "--batch",
      JSON.stringify({
        id: "reply-boundary",
        questions: [
          { id: "n", question: "Which limit?", choices: ["2", "3"], recommended: 0, points: [] },
        ],
      }),
    ])
    expect(asked.json.ok).toBe(true)
    const input = (
      asked.json.chat_questions as { calls: { questions: { id?: string; question: string }[] }[] }
    ).calls[0]
    if (!input) throw new Error("fixture picker input missing")
    await f.picker(input, "2 (Recommended)", "boundary-pick")
    const polled = await f.repo.run(["question", "poll"])
    console.log(JSON.stringify({ step: "poll", reply: polled.json }))
    expect(polled.json.ok).toBe(true)
    expect(polled.json.never).toBe(
      "Never answer for the person. Only their verified picker result or latest chat message counts.",
    )
    const app = await f.repo.run(["task", "start", "App reply control", "--app"])
    expect(String(app.json.message)).toContain("in the App")
    expect((await f.repo.run(["question", "poll"])).json.never).toContain(
      "never ask this question in your own chat or picker",
    )
  } finally {
    f.repo.cleanup()
  }
})

for (const agent of ["claude-code", "codex", "pi", "opencode"] as const) {
  place(
    `${agent} preserves numeric native labels for single, batch and multiple answers`,
    async () => {
      const f = await terminalSession(agent)
      try {
        const started = await f.repo.run([
          "task",
          "start",
          `Numeric ${agent} answers`,
          "--terminal",
        ])
        expect(started.json.ok).toBe(true)
        const found = await resolveRepo(f.ctx)
        if (!found.ok) throw new Error(found.error.message)
        const task = await loadTask(f.ctx, found.data, String(started.json.task))
        if (!task) throw new Error("fixture task missing")
        for (const kind of ["single", "batch", "multi"] as const) {
          const question = {
            id: kind,
            question: `Which ${kind} count?`,
            choices: ["2", "3"],
            recommended: 0,
            points: [],
            ...(kind === "multi" ? { multi: true } : {}),
          }
          const asked = await f.repo.run(
            kind === "single"
              ? ["question", "ask", JSON.stringify(question)]
              : ["question", "ask", "--batch", JSON.stringify({ id: kind, questions: [question] })],
          )
          expect(asked.json.ok, asked.stdout).toBe(true)
          const input = (
            asked.json.chat_questions as {
              calls: { questions: { id?: string; question: string }[] }[]
            }
          ).calls[0]
          if (!input) throw new Error("fixture picker input missing")
          const replay = await f.picker(input, "2 (Recommended)", `${kind}-pick`)
          await replay()
          const saved = (await answeredQuestions(f.ctx, task)).find((answer) => answer.id === kind)
          console.log(JSON.stringify({ agent, kind, selected: "2 (Recommended)", saved }))
          expect(saved?.choice).toBe("2")
          if (kind === "multi") expect(saved?.pickedLabels).toEqual(["2"])
        }
        const typed = await f.repo.run([
          "question",
          "ask",
          JSON.stringify({
            id: "typed",
            question: "Which typed count?",
            choices: ["2", "3"],
            recommended: 0,
          }),
        ])
        expect(typed.json.ok).toBe(true)
        await f.user("2")
        expect((await f.repo.run(["question", "answered", "2", "--id", "typed"])).json.ok).toBe(
          true,
        )
        expect(
          (await answeredQuestions(f.ctx, task)).find((answer) => answer.id === "typed")?.choice,
        ).toBe("3")
        expect(await answeredQuestions(f.ctx, task)).toHaveLength(4)
      } finally {
        f.repo.cleanup()
      }
    },
  )
}

place(
  "a live run follows public task answer-mode switches before emitting permission notices",
  async () => {
    const f = await terminalSession("codex")
    try {
      const started = await f.repo.run(["task", "start", "Switch live answer mode", "--app"])
      expect(started.json.ok).toBe(true)
      const status = await f.repo.run(["status"])
      const task = String((status.json.task as { id: string }).id)
      const made = createRun(f.ctx.home, {
        agent: "codex",
        cwd: f.repo.repo,
        purpose: { kind: "task", task },
        idempotencyKey: "switch-mode",
        settings: {
          answers: "app",
          perm: "own",
          typeFrom: "keyPaired",
          onQuit: "keep",
          windowMode: "fold",
        },
      })
      const run = updateRun(f.ctx.home, made.id, 1, {
        task,
        status: "running",
        waitSince: new Date(Date.now() - 10_000).toISOString(),
      })
      expect(
        runLiveNoticeOf(await summarizeRun(f.ctx, run, true, true), Date.now())?.title,
      ).toContain("asks for permission")
      for (const answers of ["terminal", "app"] as const) {
        expect((await f.repo.run(["task", "set", `answers=${answers}`])).json.ok).toBe(true)
        const summary = await summarizeRun(f.ctx, run, true, true)
        const notice = runLiveNoticeOf(summary, Date.now())
        console.log(
          JSON.stringify({ task, answers, summaryAnswers: summary.settings?.answers, notice }),
        )
        expect(summary.settings?.answers).toBe(answers)
        if (answers === "terminal") expect(notice).toBeNull()
        else expect(notice?.title).toContain("asks for permission")
        expect(readRun(f.ctx.home, run.id)?.settings?.answers).toBe("app")
      }
    } finally {
      f.repo.cleanup()
    }
  },
)

// Run summaries keep lifecycle truth even after the task has left the active list.
place("a retained run exposes archive state independently of the active task list", async () => {
  const f = await terminalSession("codex")
  try {
    expect(
      (await f.repo.run(["task", "start", "Archive a retained session", "--app"])).json.ok,
    ).toBe(true)
    const found = await resolveRepo(f.ctx)
    if (!found.ok) throw new Error(found.error.message)
    const status = await f.repo.run(["status"])
    const slug =
      String((status.json.task as { id: string }).id)
        .split("~")
        .at(-1) ?? ""
    const task = await loadTask(f.ctx, found.data, slug)
    if (!task) throw new Error("fixture task missing")
    const taskId = `${task.repoId}~${task.slug}`
    const run = createRun(f.ctx.home, {
      agent: "codex",
      purpose: { kind: "task", task: taskId },
      cwd: f.repo.repo,
      idempotencyKey: "lifecycle",
    })
    expect((await summarizeRun(f.ctx, run, true, true)).taskLifecycle?.archived).toBe(false)
    await setArchived(f.ctx, task, true)
    expect((await summarizeRun(f.ctx, run, true, true)).taskLifecycle?.archived).toBe(true)
    expect(readRun(f.ctx.home, run.id)).not.toBeNull()
  } finally {
    f.repo.cleanup()
  }
})
