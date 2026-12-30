import { beforeAll, expect, test } from "bun:test"
import { watch } from "node:fs/promises"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { buildStarted } from "../../src/core/done/build.ts"
import { type ChatQuestion, readGate } from "../../src/core/gate/gate.ts"
import { chatReview } from "../../src/core/gate/gate-chat.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { answeredQuestions, openQuestion } from "../../src/core/task/question.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { underItsAgent } from "../helpers/processesAbove.ts"
import { fixtureOutputPath, runAgent } from "../helpers/scriptedAgent.ts"
import { terminalSession } from "../helpers/terminal-session.ts"
import { ensureBuilt } from "../helpers/tmpRepo.ts"
import { budget } from "../helpers/windowsBudget.ts"

beforeAll(ensureBuilt)

// What the desktop is asked for, as each system asks it. macOS opens the App with `open` and
// notifies with `osascript`. Windows opens it with `rundll32.exe url.dll,FileProtocolHandler` and
// has no notifier at all (src/cli/browser.ts), so the Windows witness is the launch alone, and
// none of the other systems' programs may appear beside it. Linux needs a desktop session that a
// container runner does not have (screenOf answers "container").
const DESKTOP =
  process.platform === "win32"
    ? {
        launch: "url.dll,FileProtocolHandler",
        notified: null,
        others: ["osascript", "notify-send"],
      }
    : { launch: "/open", notified: "/osascript", others: [] }

// Each case builds a session, repository and App of its own, so the five run side by side.
test.concurrent.skipIf(process.platform === "linux")(
  "desktop witnesses observe App launches and notifications",
  async () => {
    const f = await terminalSession()
    const server = await startCockpit(f.repo)
    const controller = new AbortController()
    const events = watch(f.repo.root, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(budget(5000))]),
    })
    const observed = (async () => {
      for await (const _ of events) {
        if (!(await Bun.file(f.witnesses).exists())) continue
        const text = await Bun.file(f.witnesses).text()
        if (
          text.includes(DESKTOP.launch) &&
          (DESKTOP.notified === null || text.includes(DESKTOP.notified))
        )
          return text
      }
      throw new Error("App did not reach both desktop witnesses")
    })()
    try {
      expect((await f.repo.run(["task", "start", "App witness control", "--app"])).json.ok).toBe(
        true,
      )
      expect(
        (
          await f.repo.run([
            "question",
            "ask",
            JSON.stringify({
              id: "app-control",
              question: "Keep the App default?",
              choices: ["Yes", "No"],
              recommended: 0,
            }),
            "--wait-seconds",
            "1",
          ])
        ).json.ok,
      ).toBe(true)
      const text = await observed
      if (DESKTOP.notified !== null) expect(text).toContain("display notification")
      else expect(text).toContain(server.base)
      for (const other of DESKTOP.others) expect(text).not.toContain(other)
    } finally {
      controller.abort()
      await observed.catch(() => {})
      await server.kill()
      f.repo.cleanup()
    }
  },
)

type Option = { label: string; description: string }

for (const agent of ["claude-code", "codex"] as const) {
  test.concurrent(
    `${agent} walks Plan, Implement and Verify in Terminal mode, and only a stop opens the browser`,
    async () => {
      const f = await terminalSession(agent)
      const { repo } = f
      const server = await startCockpit(repo)
      try {
        expect((await repo.run(["settings", "set", "answers", "terminal"])).code).toBe(0)
        const original = repo.run
        let slug = ""
        let interactions = false
        const gates: string[] = []
        let pendingReview: ChatQuestion | null = null
        repo.run = async (args, options) => {
          // The person's answer is due where the agent checks for it after a gate opens.
          if (args[0] === "gate" && args[1] === "wait" && pendingReview !== null) {
            const q = pendingReview
            pendingReview = null
            const ask = async (label: string, call: string, under?: string) => {
              const shown = await original([
                "question",
                "ask",
                "--batch",
                JSON.stringify({ id: call, questions: [{ ...q, id: `${q.id}-${call}` }] }),
              ])
              expect(shown.json.ok, shown.stdout).toBe(true)
              const input = (
                shown.json.chat_questions as {
                  calls: { questions: { id?: string; question: string; options: Option[] }[] }[]
                }
              ).calls[0]
              if (!input) throw new Error(`gate picker input missing: ${shown.stdout}`)
              if (under)
                for (const option of input.questions[0]?.options ?? []) option.description = under
              await f.picker(input, label, call)
            }
            if (q.gate === "01-plan.md") {
              await ask("Show the Plan", "show-plan")
              const ref = await resolveRepo(f.ctx)
              if (!ref.ok) throw new Error(ref.error.message)
              const task = await loadTask(f.ctx, ref.data, slug)
              if (!task) throw new Error("fixture task missing")
              expect((await readGate(f.ctx, task))?.decision).toBe("pending")
              expect((await original(["read", "01-plan.md", "--lead"])).json.printed).toContain(
                "version",
              )
            }
            const call = `approve-${q.gate.replaceAll(".", "-")}`
            // A click approves by itself; words typed into the dialog do once the agent has read them.
            if (q.gate !== "01-plan.md" && agent === "codex") {
              // Codex keeps only the choice taken: one that names another review approves nothing.
              await ask(
                "Approve",
                `${call}-other`,
                "The change as reviewed at 25:00. Nothing is pushed",
              )
              const ref = await resolveRepo(f.ctx)
              const task = ref.ok ? await loadTask(f.ctx, ref.data, slug) : null
              expect(task && (await readGate(f.ctx, task))?.decision).toBe("pending")
              await ask("Approve", call)
              // The click recorded itself; its agent often records it once more.
              const again = await original(["gate", "decide", "approve", "--asked", "Approve"])
              expect(again.json, again.stdout).toMatchObject({ ok: true, already: true })
            } else if (q.gate === "01-plan.md" && agent === "claude-code") {
              await ask("Approve Plan (Recommended)", call)
              // The App shows the build from the click on, long before the first edit.
              const ref = await resolveRepo(f.ctx)
              const task = ref.ok ? await loadTask(f.ctx, ref.data, slug) : null
              expect(task && (await buildStarted(f.ctx, task))).toBe(true)
            } else {
              await ask("Looks good to me. No pull request yet.", call)
              const said = async (words: string) =>
                gateCmd(underItsAgent(f.ctx), ["decide", "approve", "--asked", words])
              expect((await said("Clears the Plan")).ok).toBe(false)
              expect(await said("Looks good to me")).toMatchObject({
                ok: true,
                data: { decision: "approved" },
              })
            }
          }
          const result = await original(args, options)
          // Before a stop nothing is there to read, so nothing opens on the desktop.
          const stop = args[0] !== "question" && result.json.chat_questions !== undefined
          if (gates.length === 0 && !stop) expect(await Bun.file(f.witnesses).exists()).toBe(false)
          if (typeof result.json.task === "string") slug = result.json.task
          if (stop) {
            const ref = await resolveRepo(f.ctx)
            const task = ref.ok ? await loadTask(f.ctx, ref.data, slug) : null
            const gate = task && (await readGate(f.ctx, task))
            if (!task || !gate) throw new Error(`no approval is open: ${result.stdout}`)
            pendingReview = (await chatReview(f.ctx, task, gate.target)).at(-1) ?? null
            gates.push(gate.target)
          }
          if (!interactions && result.json.phase === "task") {
            interactions = true
            const q = (id: string) =>
              JSON.stringify({
                id,
                question: "Choose the delivery?",
                choices: ["First", "Second", "Third"],
                recommended: 0,
                why: "Keep the scope small.",
                points: [],
              })
            expect((await original(["question", "ask", q("typed")])).json.status).toBe(
              "asked_in_chat",
            )
            await original(["hook", "prompt"], {
              input: JSON.stringify({ session_id: f.session, prompt: "2", cwd: repo.repo }),
            })
            expect((await original(["question", "answered", "2", "--id", "typed"])).json.ok).toBe(
              false,
            )
            await f.user("2")
            expect((await original(["question", "answered", "2", "--id", "typed"])).json.ok).toBe(
              true,
            )
            expect((await original(["question", "answered", "2", "--id", "typed"])).json.ok).toBe(
              false,
            )
            await original(["question", "ask", q("concurrent")])
            const listed = (await server.json("/api/tasks")).tasks as { id: string; slug: string }[]
            const taskId = listed.find((row) => row.slug === slug)?.id
            expect(taskId).toBeDefined()
            const answer = await server.api(
              `/api/tasks/${encodeURIComponent(taskId as string)}/question/answer`,
              { method: "POST", body: JSON.stringify({ id: "concurrent", choice: 2 }) },
            )
            // Only the agent asks here: the App takes no answer, and the one given here counts.
            expect(answer.status).toBe(409)
            expect((await original(["question", "poll"])).json.answered_meanwhile).toBeUndefined()
            await f.user("3")
            expect(
              (await original(["question", "answered", "3", "--id", "concurrent"])).json.ok,
            ).toBe(true)
            const ref = await resolveRepo(f.ctx)
            if (!ref.ok) throw new Error(ref.error.message)
            const task = await loadTask(f.ctx, ref.data, slug)
            if (!task) throw new Error("fixture task missing")
            const native = await original(["question", "ask", q("native")])
            const input = (
              native.json.chat_questions as {
                calls: { questions: { id?: string; question: string }[] }[]
              }
            ).calls[0]
            if (!input) throw new Error("native input missing")
            const forged = await f.picker(input, "Second", "forged-picker", false)
            expect((await openQuestion(f.ctx, task))?.id).toBe("native")
            const replay = await f.picker(input, "Second", "verified-picker")
            expect(
              (await answeredQuestions(f.ctx, task)).filter((q) => q.id === "native"),
            ).toMatchObject([{ choice: "Second", via: "chat", agent }])
            await original(["question", "ask", q("after-replay")])
            await replay()
            await forged()
            expect((await openQuestion(f.ctx, task))?.id).toBe("after-replay")
            await original(["question", "cancel", "--id", "after-replay"])
          }
          return result
        }
        // No start flag: the saved `answers terminal` above puts this task in the agent.
        const trace = await runAgent(repo, "add a version flag without leaving the terminal", {
          answers: "saved",
          build: true,
          gate: () => "external",
        })
        expect(trace.final.json.ok, trace.final.stdout).toBe(true)
        expect(trace.phases).toEqual(["plan", "plan-written", "implement", "final", "shipped"])
        const shipped = trace.final.json
        expect(shipped).toMatchObject({ phase: "ship" })
        expect(shipped.description).toContain("## Why\n")
        expect(
          await Bun.file(
            fixtureOutputPath(repo, shipped.description_file, "PR description"),
          ).text(),
        ).toBe(String(shipped.description))
        // A long step text is served in its brief file; the reply points there.
        const ref = shipped.instructions_ref
        expect(
          typeof ref === "string" ? await Bun.file(ref).text() : String(shipped.instructions),
        ).toContain("qualitylayer ship create --asked")
        expect(gates.length).toBeGreaterThanOrEqual(2)
        // At a stop the page to approve opens in the browser: Linux needs a desktop session for it.
        if (process.platform !== "linux")
          expect(await Bun.file(f.witnesses).text()).toContain(DESKTOP.launch)
      } finally {
        await server.kill()
        repo.cleanup()
      }
    },
    budget(180_000),
  )
}
