import { answerBatchInChat } from "../../src/core/task/question-batch.ts"
import { admitted } from "../helpers/admission.ts"
// Comprehensive tests for the unified workflow Stop-hook continuation guard (Opus 5.5 + Astra 6.3
// consensus): clean-stop allowlist across all agent payload shapes, autonomous Implement/Verify
// continuation, human boundaries, side-question disarming, synthetic-continuation marker,
// progress/oscillation caps, and real compiled `hook live Stop --agent antigravity`.

import { describe, expect, test } from "bun:test"
import { mkdir, utimes, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { readGate, writeGate } from "../../src/core/gate/gate-types.ts"
import type { Admission } from "../../src/core/licensing-client/contract.ts"
import {
  CONTINUATION_MARKER,
  isCleanStopPayload,
  normalizeHookPayload,
  stopErrorWords,
} from "../../src/core/live/hook-payload.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { enqueuePendingWake, readPendingWakes } from "../../src/core/run/pending-wake.ts"
import { armStepOwner, evaluateStopGuard, recordTurnPrompt } from "../../src/core/run/stop-guard.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { advance } from "../../src/core/task/machine.ts"
import { type TurnWords, turnWords } from "../../src/core/task/prompt-words.ts"
import { showQuestion } from "../../src/core/task/question-store.ts"
import { appendEvent } from "../../src/core/task/store.ts"
import { resolveTask } from "../../src/core/task/store-resolve.ts"
import { err, realCtx } from "../../src/ctx.ts"
import { wakeTaskSession } from "../../src/server/task-wake.ts"
import { writePlanBody } from "../helpers/scriptedAgent.ts"
import { TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

describe("isCleanStopPayload allowlist across agents", () => {
  test("allows continuation only on clean end-of-turn payloads", () => {
    const clean = (raw: unknown, event?: string): boolean => {
      const normalized = normalizeHookPayload(raw, event)
      return normalized !== null && isCleanStopPayload(normalized)
    }

    // Antigravity clean stop vs error/limit/cancel/non-idle
    expect(
      clean({ conversationId: "c1", terminationReason: "NO_TOOL_CALL", fullyIdle: true }, "Stop"),
    ).toBe(true)

    for (const reason of [
      "USER_CANCELED",
      "ERROR",
      "MAX_INVOCATIONS",
      "MAX_FORCED_INVOCATIONS",
      "MAX_TOKEN_BUDGET_EXCEEDED",
      "TERMINAL_CUSTOM_HOOK",
    ]) {
      expect(
        clean({ conversationId: "c1", terminationReason: reason, fullyIdle: true }, "Stop"),
      ).toBe(false)
    }

    // Claude / Codex / Grok: Stop clean vs StopFailure / stop_cancelled
    expect(clean({ session_id: "s1" }, "Stop")).toBe(true)
    expect(clean({ session_id: "s1", hook_event_name: "StopFailure" }, "StopFailure")).toBe(false)
    expect(clean({ session_id: "s1", hookEventName: "stop_cancelled" })).toBe(false)

    // Cursor: completed vs error/aborted
    expect(clean({ conversation_id: "c2", status: "completed" }, "stop")).toBe(true)
    expect(clean({ conversation_id: "c2", status: "error" }, "stop")).toBe(false)
    expect(clean({ conversation_id: "c2", status: "aborted" }, "stop")).toBe(false)

    // Copilot: lead agentStop clean vs helper with parent_agent_id
    expect(clean({ sessionId: "cp1" }, "agentStop")).toBe(true)
    const helper = normalizeHookPayload({ sessionId: "cp2", parentAgentId: "cp1" }, "agentStop")
    expect(helper?.hook_event_name).toBe("SubagentStop")
    expect(helper !== null && isCleanStopPayload(helper)).toBe(false)
  })
})

/** A task mid-Implement, bound to the session `env` names. */
async function implementing(f: Awaited<ReturnType<typeof tmpRepo>>, env: Record<string, string>) {
  await mkdir(join(f.home, ".qualitylayer"), { recursive: true })
  await writeFile(
    join(f.home, ".qualitylayer", "config.json"),
    JSON.stringify({
      gateMode: "autonomous",
      answers: "terminal",
      approvals: "terminal",
      secondOpinion: { enabled: false },
    }),
  )
  const started = await f.run(["task", "start", "Stop guard fixture", "--json"], { env })
  expect(started.code, started.stdout).toBe(0)
  const slug = (started.json as { task: string }).task
  await writePlanBody(f.repo, slug, TASK_PLAN, TASK_PLAN_AGENTS)
  expect((await f.run(["gate", "open", "plan", "--json"], { env })).code).toBe(0)
  expect((await f.run(["build", "start", "--json"], { env })).code).toBe(0)
  const ctx = admitted(realCtx({ env: { ...f.env, ...env }, cwd: f.repo }))
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  const load = async () => {
    const task = await resolveTask(ctx, repo.data, slug)
    if (!task) throw new Error("task missing")
    return task
  }
  return { ctx, load, slug }
}

test("an errored stop says what the agent showed; a limit, an interrupt and a clean stop do not", () => {
  const words = (raw: Record<string, unknown>, event = "Stop") =>
    stopErrorWords(normalizeHookPayload({ session_id: "s", ...raw }, event) ?? {})
  expect(
    words(
      { error: "server_error", last_assistant_message: "API Error: 529\n Overloaded." },
      "StopFailure",
    ),
  ).toBe("API Error: 529 Overloaded")
  expect(words({ stop_reason: "error", error_details: "socket closed" })).toBe("socket closed")
  expect(words({ status: "error" }, "stop")).toBe("")
  expect(words({ error: "rate_limit" }, "StopFailure")).toBeNull()
  expect(words({ reason: "interrupted" })).toBeNull()
  expect(words({ last_assistant_message: "Done." })).toBeNull()
  // A helper whose own turn failed is a finished helper, never the lead's turn end.
  const helper = normalizeHookPayload({ session_id: "s", agent_id: "a1" }, "StopFailure")
  expect(helper?.hook_event_name).toBe("SubagentStop")
})

test("an agent with its own command open is asked once whether it waits, again after it worked, and never called paused", async () => {
  const f = await tmpRepo()
  try {
    const session = "00000000-0000-4000-8000-0000000000b1"
    const env = { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: session }
    const { slug } = await implementing(f, env)
    const hook = async (verb: string, payload: Record<string, unknown>) =>
      (
        await f.run(["hook", verb], {
          env,
          input: JSON.stringify({ session_id: session, cwd: f.repo, ...payload }),
        })
      ).stdout.trim()
    const command = { id: "b1", type: "shell", status: "running", command: "bun test > out.log" }
    const stop = (open = true, more = {}) =>
      hook("live", { hook_event_name: "Stop", background_tasks: open ? [command] : [], ...more })
    const asks = "waiting for your own background command"

    await writeFile(join(f.repo, "out.log"), "1\n")
    expect(await stop()).toContain(asks)
    // Its command writes on: still the same wait, also in a turn something else woke.
    await writeFile(join(f.repo, "out.log"), "1\n2\n")
    expect(await stop()).toBe("")
    await hook("prompt", {
      hook_event_name: "UserPromptSubmit",
      prompt: "<task-notification><status>completed</status></task-notification>",
    })
    await writeFile(join(f.repo, "out.log"), "1\n2\n3\n")
    expect(await stop()).toBe("")

    // A server it left running does not end the build: it worked since, so it is asked again.
    for (const text of ["export const v = 1\n", "export const v = 2\n"]) {
      const file_path = join(f.repo, "feature.ts")
      const edit = {
        tool_name: "Write",
        tool_use_id: text,
        tool_input: { file_path, content: text },
      }
      await hook("live", { hook_event_name: "PreToolUse", ...edit })
      await writeFile(file_path, text)
      await hook("activity", { hook_event_name: "PostToolUse", tool_response: {}, ...edit })
      expect(await stop(), text).toContain(asks)
      expect(await stop(), text).toBe("")
    }
    // Asked in this turn, ending it again is the answer, whatever its command recorded meanwhile.
    await writeFile(join(f.repo, "feature.ts"), "export const v = 3\n")
    expect(await stop()).toContain(asks)
    await writeFile(join(f.repo, "feature.ts"), "export const v = 4\n")
    expect(await stop(true, { stop_hook_active: true })).toBe("")
    // Antigravity says the same in its own word; where a hook says nothing, the agent did no work since.
    const checks = join(f.repo, "docs/plans", slug, "records/checks.md")
    for (const said of [{ continuationActive: true }, {}]) {
      await writeFile(join(f.repo, "feature.ts"), `export const v = "${JSON.stringify(said)}"\n`)
      expect(await stop()).toContain(asks)
      await Bun.write(checks, `- T1 passed ${JSON.stringify(said)}\n`)
      expect(await stop(true, said), JSON.stringify(said)).toBe("")
    }
    // A new turn is no answer: with news on record it is asked again.
    await Bun.write(checks, "- T2 passed\n")
    expect(await stop(true, { stop_hook_active: false })).toContain(asks)
    // QualityLayer's own checks always end: nothing is asked.
    await writeFile(join(f.repo, "feature.ts"), "export const v = 5\n")
    const own = [{ ...command, command: "qualitylayer check steps" }]
    expect(await stop(true, { background_tasks: own })).toBe("")

    // Nothing open: the guard as always, up to the pause it tells the person.
    const alone = await stop(false)
    expect(alone).toContain(CONTINUATION_MARKER)
    expect(alone).not.toContain(asks)
    expect(await stop(false)).toContain(CONTINUATION_MARKER)
    expect(await stop(false)).toContain("Claude Code stopped before this step was finished.")

    // A build asks nothing by itself; the question QualityLayer handed to this chat may be asked, in
    // the person's language.
    const picker = (question: string) =>
      hook("ask", {
        hook_event_name: "PreToolUse",
        tool_name: "AskUserQuestion",
        tool_input: { questions: [{ question, header: "Datei", options: [{ label: "Ja" }] }] },
      })
    expect(await picker("Welche Datei?")).toContain("The build runs unattended")
    const choices = [{ label: "Keep it red" }, { label: "Stop" }]
    const asked = {
      question: "Keep the check red?",
      choices,
      recommended: 0,
      why: "It was before.",
    }
    const handed = await f.run(["question", "ask", JSON.stringify(asked), "--json"], { env })
    expect(handed.json, handed.stdout).toMatchObject({ status: "asked_in_chat" })
    expect(await picker("Soll die Prüfung rot bleiben?")).toBe("")
  } finally {
    await f.cleanup()
  }
})

describe("a stop that is no clean end of turn", () => {
  test("keeps the App's queued approval or answer for the next clean stop", async () => {
    const f = await tmpRepo()
    try {
      const session = "00000000-0000-4000-8000-0000000000e1"
      const env = { CURSOR_AGENT: "1", CURSOR_CONVERSATION_ID: session }
      const { ctx, load } = await implementing(f, env)
      await enqueuePendingWake(ctx, await load(), {
        kind: "answers-ready",
        questionIds: ["export-format"],
      })
      const stop = async (status: string) =>
        (
          await f.run(["hook", "live", "stop", "--agent", "cursor"], {
            env,
            input: JSON.stringify({ conversation_id: session, status, workspace_roots: [f.repo] }),
          })
        ).stdout.trim()

      expect(await stop("error")).toBe("")
      expect(await readPendingWakes(ctx, await load())).toHaveLength(1)
      expect(await stop("completed")).toContain("question poll")
      expect(await readPendingWakes(ctx, await load())).toHaveLength(0)
    } finally {
      await f.cleanup()
    }
  })
})

describe("whose words switch the guard off", () => {
  test("only the person's question or stop does; answers, go-aheads and corrections do not", () => {
    const said: Record<TurnWords, string[]> = {
      harness: [
        "<task-notification>\n<status>completed</status>\n<result>stop here?</result>\n</task-notification>",
        '<agent-message from="helper">done, continue</agent-message>\n\nThat is another agent.',
        '<cross-session-message from="x">wait</cross-session-message>',
      ],
      go: ["continue", "ok, go ahead", "weiter", "don't stop, keep going", "/ql", "ql verify"],
      work: [
        "go",
        "ok",
        "B",
        "1",
        "ja",
        "use option B",
        "use tabs, not spaces",
        "続けて",
        "vas-y",
      ].concat([
        "Wait, use tabs",
        "stop using semicolons",
        "stop the dev server and restart it",
        // A question that asks for work, or comes with it, is work.
        "Please implement the fix. Can you run the tests too?",
        "Can you fix the failing tests?",
        "Could you use tabs?",
        "What does it print? Fix the label too.",
        "wait until the tests pass, then merge it",
      ]),
      stop: ["stop here", "Stop.", "please stop for now", "finish T3 and then stop", "wait"].concat(
        [
          "hold on",
          "stop after this card",
          "don't continue yet",
          "nicht weiter",
          "warte kurz",
          "Good work. Stop here, we continue tomorrow",
          "Wait until I confirm.",
          "wait until I have looked at it, I am in a call",
          "warte bis ich zurück bin",
          "Please stop immediately.",
          "Stop the agent.",
          "Wait for my approval.",
          "Wait for me to confirm before continuing.",
          "warte auf mich",
        ],
      ),
      question: ["What does src/main.ts do?", "Is that right?", "Warum Tabs?"].concat([
        "Did the tests pass? How far are you?",
        "How should we go on?",
      ]),
    }
    for (const [kind, messages] of Object.entries(said))
      for (const message of messages)
        expect(`${turnWords(message)}: ${message}`).toBe(`${kind}: ${message}`)
  })

  test("a helper's report, a short reply or QualityLayer's own refusal never lets a build stop silently", async () => {
    const f = await tmpRepo()
    try {
      const session = "0199aaaa-bbbb-7ccc-8ddd-000000000001"
      const env = { CODEX_THREAD_ID: session }
      const { slug } = await implementing(f, env)
      const hook = async (verb: "live" | "prompt", payload: Record<string, unknown>) =>
        (
          await f.run(["hook", verb], {
            env,
            input: JSON.stringify({ session_id: session, cwd: f.repo, turn_id: "t1", ...payload }),
          })
        ).stdout.trim()
      const say = (prompt: string) =>
        hook("prompt", { hook_event_name: "UserPromptSubmit", prompt })
      let edits = 0
      // Each stop follows an edit, so only the person's words and the caps decide.
      const stops = async () => {
        await writeFile(join(f.repo, "progress.ts"), `export const n = ${++edits}\n`)
        return (await hook("live", { hook_event_name: "Stop" })) === ""
      }
      const command = async (...args: string[]) => {
        const ran = await f.run([...args, "--json"], { env })
        expect(ran.code, ran.stdout).toBe(0)
      }

      const report =
        "<task-notification>\n<status>completed</status>\n<result>Slice 1 is in.</result>\n</task-notification>"
      await say(report)
      expect(await stops()).toBe(false)
      await say("use option B")
      expect(await stops()).toBe(false)

      // Codex's own question tool, refused by QualityLayer.
      const refused = await hook("live", {
        hook_event_name: "PreToolUse",
        tool_name: "request_user_input",
        tool_use_id: "c1",
        tool_input: { questions: [] },
      })
      expect(refused).toContain("deny")
      expect(await stops()).toBe(false)

      // A question ends the turn, also when a helper reports in it, until the build goes on.
      await say("What does src/main.ts do?")
      expect(await stops()).toBe(true)
      await say(report)
      expect(await stops()).toBe(true)
      await command("progress", "Slice 2 of 3")
      expect(await stops()).toBe(false)

      // The person's stop holds through the agent's own commands and a thank you.
      await say("stop here please")
      await command("progress", "Paused after slice 2")
      expect(await stops()).toBe(true)
      await say("thanks")
      expect(await stops()).toBe(true)
      await say("weiter")
      expect(await stops()).toBe(false)

      // Esc is a stop too: small talk after it does not send the agent back to work.
      await hook("live", { hook_event_name: "Stop", reason: "interrupted" })
      await say("thanks")
      expect(await stops()).toBe(true)
      await command("progress", "Slice 3 of 3")
      expect(await stops()).toBe(false)

      // A visiting session's command moves the owner row; the recorded lead stays guarded.
      const visitor = { CODEX_THREAD_ID: "0199aaaa-bbbb-7ccc-8ddd-0000000000ff" }
      await command("need", "An API key. The test needs it", "--for", "T1")
      const visited = await f.run(["need", "resolved", "T1", "--task", slug, "--json"], {
        env: visitor,
      })
      expect(visited.code, visited.stdout).toBe(0)
      const took = await f.run(["need", "list", "--json"], { env: visitor })
      expect(took.code, took.stdout).toBe(0)
      expect(await stops()).toBe(false)
    } finally {
      await f.cleanup()
    }
  })
})

describe("a person's stop and the caps hold", () => {
  const codex = async (f: Awaited<ReturnType<typeof tmpRepo>>) => {
    const session = "0199aaaa-bbbb-7ccc-8ddd-000000000009"
    const env = { CODEX_THREAD_ID: session }
    const { ctx, load } = await implementing(f, env)
    const hook = async (verb: "live" | "prompt", payload: Record<string, unknown>) =>
      (
        await f.run(["hook", verb], {
          env,
          input: JSON.stringify({ session_id: session, cwd: f.repo, turn_id: "t1", ...payload }),
        })
      ).stdout.trim()
    return {
      ctx,
      load,
      say: (prompt: string) => hook("prompt", { hook_event_name: "UserPromptSubmit", prompt }),
      stop: () => hook("live", { hook_event_name: "Stop" }),
      tool: (from: Record<string, unknown> = {}) =>
        hook("live", {
          ...from,
          hook_event_name: "PreToolUse",
          tool_name: "shell",
          tool_use_id: "c1",
          tool_input: { command: "ls" },
        }),
    }
  }
  const report =
    "<task-notification><status>completed</status><result>Done</result></task-notification>"

  test("news waits until the person goes on; their own answer in the App sends the agent on", async () => {
    const f = await tmpRepo()
    try {
      const { ctx, load, say, stop, tool } = await codex(f)
      const task = await load()
      const pending = async () => (await readPendingWakes(ctx, task)).length
      const news = { kind: "need-resolved", needFor: "T1" } as const

      await enqueuePendingWake(ctx, task, news)
      // Also not with the message that says stop, or one that is no word to go on.
      expect(await say("Stop here.")).not.toContain("T1")
      expect(await tool()).toBe("")
      expect(await stop()).toBe("")
      expect(await say(report)).not.toContain("T1")
      expect(await stop()).toBe("")
      expect(await say("thanks")).not.toContain("T1")
      expect(await stop()).toBe("")
      expect(await pending()).toBe(1)
      expect(await say("go on")).toContain("T1")
      expect(await pending()).toBe(0)

      // A helper's tool call leaves the news for the lead's own next one.
      await enqueuePendingWake(ctx, task, news)
      expect(await tool({ agent_id: "a1" })).toBe("")
      expect(await pending()).toBe(1)
      expect(await tool()).toContain("T1")
      expect(await pending()).toBe(0)
      expect(await stop()).toContain(CONTINUATION_MARKER)

      await say("stop here")
      await wakeTaskSession(ctx, task, news)
      expect(await stop()).toBe("")
      await wakeTaskSession(ctx, task, { kind: "answers-ready", questionIds: ["q1"] })
      const sent = await stop()
      expect(sent).toContain("question poll")
      expect(sent).toContain("T1")
      expect(await stop()).toContain(CONTINUATION_MARKER)
    } finally {
      await f.cleanup()
    }
  })

  test("the same bytes written again are no progress, and a helper's report gives no new budget", async () => {
    const f = await tmpRepo()
    try {
      const { say, stop } = await codex(f)
      await say("continue")
      let at = 1_700_000_000
      const rewrite = async (path: string, text: string) => {
        await writeFile(join(f.repo, path), text)
        await utimes(join(f.repo, path), at, ++at)
      }
      const goesOn = async (path: string, text: string) => {
        await rewrite(path, text)
        return (await stop()).includes(CONTINUATION_MARKER)
      }
      expect(await goesOn("check.log", "ok\n")).toBe(true)
      expect(await goesOn("check.log", "ok\n")).toBe(true)
      expect(await goesOn("check.log", "ok\n")).toBe(false)
      await say(report)
      expect(await goesOn("check.log", "ok\n")).toBe(false)
      // Files that change without the task's record moving: up to the cap of six in all.
      for (const n of [3, 4, 5, 6]) expect(await goesOn("part.ts", `${n}\n`), String(n)).toBe(true)
      expect(await goesOn("part.ts", "7\n")).toBe(false)
      await say(report)
      expect(await goesOn("part.ts", "8\n")).toBe(false)
      await say("weiter")
      expect(await goesOn("part.ts", "9\n")).toBe(true)
    } finally {
      await f.cleanup()
    }
  })

  test("a build that keeps ticking cards goes on after every early stop, far past the cap", async () => {
    const f = await tmpRepo()
    try {
      const { ctx, load, say, stop } = await codex(f)
      const cards = join((await load()).dir, "agents", "02-implement.md")
      const tick = (done: number) =>
        ctx.fs.atomicWrite(
          cards,
          Array.from({ length: 10 }, (_, n) => `- [${n < done ? "x" : " "}] T${n + 1}\n`).join(""),
        )
      await say("continue")
      for (let done = 1; done <= 10; done++) {
        await tick(done)
        // Nobody writes in between; a helper reports now and then.
        if (done % 3 === 0) await say(report)
        expect(await stop(), String(done)).toContain(CONTINUATION_MARKER)
      }
      // Then only files change: six more since the last card at most, then it ends.
      let more = 0
      for (let n = 0; n < 8; n++) {
        await writeFile(join(f.repo, "check-output.log"), `run ${n}\n`)
        if ((await stop()).includes(CONTINUATION_MARKER)) more += 1
      }
      expect(more).toBe(5)
    } finally {
      await f.cleanup()
    }
  })
})

describe("evaluateStopGuard lifecycle and safety caps", () => {
  test("continues mid-Implement, respects side questions, tracks source edits as progress, and caps stuck loops", async () => {
    const f = await tmpRepo()
    try {
      const env = {
        ...f.env,
        ANTIGRAVITY_AGENT: "1",
        ANTIGRAVITY_CONVERSATION_ID: "conv-agy-1",
      }
      const cfgDir = join(f.home, ".qualitylayer")
      await mkdir(cfgDir, { recursive: true })
      await writeFile(
        join(cfgDir, "config.json"),
        JSON.stringify(
          {
            gateMode: "autonomous",
            answers: "terminal",
            approvals: "terminal",
            secondOpinion: { enabled: false },
          },
          null,
          2,
        ),
      )

      const started = await f.run(["task", "start", "Never stall implement test", "--json"], {
        env,
      })
      expect(started.code).toBe(0)
      const slug = (started.json as { task: string }).task
      await writePlanBody(f.repo, slug, TASK_PLAN, TASK_PLAN_AGENTS)

      const ctx = admitted(realCtx({ env, cwd: f.repo }))
      const repo = await resolveRepo(ctx)
      if (!repo.ok) throw new Error(repo.error.message)
      const load = async () => {
        const t = await resolveTask(ctx, repo.data, slug)
        if (!t) throw new Error("task missing")
        return t
      }

      // 1. Conversational Plan before approval -> ALLOW stop!
      const cleanStop = { raw_event: "Stop", termination_reason: "NO_TOOL_CALL", fully_idle: true }
      const dPlan = await evaluateStopGuard(ctx, await load(), "conv-agy-1", cleanStop)
      expect(dPlan.action).toBe("allow")

      // 2. Auto-approved Plan before `build start` -> CONTINUE!
      const opened = await f.run(["gate", "open", "plan", "--json"], { env })
      expect(opened.code).toBe(0)
      expect((opened.json as { autoApproved?: boolean }).autoApproved).toBe(true)

      // Without a licence every command would refuse it: the agent stops, and nothing is counted.
      const refused: Admission = {
        check: async () => err({ code: "licence_required", message: "ended", url: "" }),
        invalidate: () => {},
      }
      const unlicensed = { ...ctx, admission: refused }
      const dUnlicensed = await evaluateStopGuard(unlicensed, await load(), "conv-agy-1", cleanStop)
      expect(dUnlicensed).toMatchObject({ action: "allow", reason: "no-licence" })

      const dAfterApprove = await evaluateStopGuard(ctx, await load(), "conv-agy-1", cleanStop)
      expect(dAfterApprove.action).toBe("continue")
      if (dAfterApprove.action === "continue") {
        expect(dAfterApprove.reason).toContain("build start")
        expect(dAfterApprove.reason).toContain(CONTINUATION_MARKER)
      }

      // 3. Start Implement -> clean Stop mid-Implement MUST CONTINUE!
      const built = await f.run(["build", "start", "--json"], { env })
      expect(built.code).toBe(0)
      const taskImpl = await load()

      const dImpl1 = await evaluateStopGuard(ctx, taskImpl, "conv-agy-1", cleanStop)
      expect(dImpl1.action).toBe("continue")
      // Second stop with same fingerprint (revisit #2) -> still continues (budget = 2)
      const dImpl2 = await evaluateStopGuard(ctx, taskImpl, "conv-agy-1", cleanStop)
      expect(dImpl2.action).toBe("continue")
      // Third stop with zero progress -> hits no-progress cap -> ALLOW!
      const dImplCap = await evaluateStopGuard(ctx, taskImpl, "conv-agy-1", cleanStop)
      expect(dImplCap.action).toBe("allow")
      expect(dImplCap.reason).toBe("no-progress-or-oscillation")

      // 4. Editing a source file changes working-tree fingerprint -> resumes continuation cleanly!
      await writeFile(join(f.repo, "src-change.ts"), "export const v = 1\n")
      const dAfterEdit = await evaluateStopGuard(ctx, taskImpl, "conv-agy-1", cleanStop)
      expect(dAfterEdit.action).toBe("continue")

      // 5. Genuine side question disarms guard -> ALLOW stop!
      await recordTurnPrompt(ctx, taskImpl, "conv-agy-1", "What does src/main.ts do?")
      const dSideQ = await evaluateStopGuard(ctx, taskImpl, "conv-agy-1", cleanStop)
      expect(dSideQ.action).toBe("allow")
      expect(dSideQ.reason).toBe("person-question")

      // 6. Workflow command re-arms guard; synthetic [ql-continue] preserves armed state & budget!
      await armStepOwner(ctx, taskImpl.runtimeDir, keyOf("conv-agy-1"))
      await recordTurnPrompt(
        ctx,
        taskImpl,
        "conv-agy-1",
        `Task ${slug} is still in Implement. ${CONTINUATION_MARKER}`,
      )
      const dReArmed = await evaluateStopGuard(ctx, taskImpl, "conv-agy-1", cleanStop)
      expect(dReArmed.action).toBe("continue")

      // 8. Real compiled CLI `hook live Stop --agent antigravity` outputs Antigravity `{ decision: "continue", reason }`!
      await recordTurnPrompt(ctx, taskImpl, "conv-agy-1", "Continue the qualitylayer build")
      await writeFile(join(f.repo, "src-change.ts"), "export const v = 2\n")
      const hookPayload = JSON.stringify({
        conversationId: "conv-agy-1",
        cwd: f.repo,
        workspacePaths: [f.repo],
        terminationReason: "NO_TOOL_CALL",
        fullyIdle: true,
        hookEventName: "Stop",
      })
      const hookProc = await f.run(["hook", "live", "Stop", "--agent", "antigravity"], {
        env,
        input: hookPayload,
      })
      expect(hookProc.code).toBe(0)
      const out = JSON.parse(hookProc.stdout.trim()) as {
        decision?: string
        reason?: string
      }
      expect(out.decision).toBe("continue")
      expect(out.reason).toContain(CONTINUATION_MARKER)

      // 11. Verify stage: continues while checking/fixing, allows when waiting on human ("yours"/"asked").
      const advanced = await advance(ctx, await load(), "tasks_complete")
      expect(advanced.ok).toBe(true)
      await recordTurnPrompt(ctx, await load(), "conv-agy-1", "continue verify")
      const dVerifyChecking = await evaluateStopGuard(ctx, await load(), "conv-agy-1", cleanStop)
      expect(dVerifyChecking.action).toBe("continue")
      if (dVerifyChecking.action === "continue") {
        expect(dVerifyChecking.reason).toContain("Verify")
        // `verify judge` opens the review.
        expect(dVerifyChecking.reason).not.toContain("gate open final")
      }

      await appendEvent(ctx, await load(), { event: "verify_result", passed: false })
      const dVerifyFixing = await evaluateStopGuard(ctx, await load(), "conv-agy-1", cleanStop)
      expect(dVerifyFixing.action).toBe("continue")
      if (dVerifyFixing.action === "continue") {
        expect(dVerifyFixing.reason).toContain("verify recheck")
      }

      // A person answers in the terminal only once the agent is allowed to stop. A
      // second open batch still waits when the first one has already been answered.
      const stop = async () => {
        const result = await f.run(["hook", "live", "Stop", "--agent", "antigravity"], {
          env,
          input: hookPayload,
        })
        expect(result.code).toBe(0)
        return result.stdout.trim()
      }
      for (const id of ["q8", "q9"]) {
        const input = JSON.stringify({
          id: `b-${id}`,
          title: "Decisions",
          questions: [
            {
              id,
              question: `Which format for ${id}?`,
              choices: [{ label: "Plain" }, { label: "Rich" }],
              recommended: 0,
              points: [],
            },
          ],
        })
        const ask = await f.run(["question", "ask", "--batch", "--file", "-", "--json"], {
          env,
          input,
        })
        expect(ask.code, ask.stdout).toBe(0)
      }
      for (const id of ["q8", "q9"]) {
        const next = await f.run(["next", "--json"], { env })
        expect(next.json).toMatchObject({
          mode: "fixing",
          waiting_for: "the person's answer",
          moves: [{ command: "qualitylayer next", by: "person" }],
        })
        expect(await stop()).toBe("")
        const answered = await answerBatchInChat(ctx, await load(), id, "Plain")
        expect(answered.ok, JSON.stringify(answered)).toBe(true)
      }
      await recordTurnPrompt(ctx, await load(), "conv-agy-1", "continue verify")
      expect(await stop()).toContain(CONTINUATION_MARKER)
      expect((await f.run(["next", "--json"], { env })).json.waiting_for).toBeUndefined()

      const permission = await f.run(
        [
          "need",
          "Allow a sample export. The test needs permission.",
          "--for",
          "T1",
          "--kind",
          "permission",
        ],
        { env },
      )
      expect(permission.code, permission.stdout).toBe(0)
      const pending = await f.run(["next", "--json"], { env })
      expect(pending.json).toMatchObject({ mode: "fixing", waiting_for: "the person's permission" })
      expect(await stop()).toBe("")
      const resolved = await f.run(["need", "resolved", "T1"], { env })
      expect(resolved.code, resolved.stdout).toBe(0)
      await recordTurnPrompt(ctx, await load(), "conv-agy-1", "continue verify")
      expect(await stop()).toContain(CONTINUATION_MARKER)

      await appendEvent(ctx, await load(), { event: "verify_result", passed: true })
      const dVerifyYours = await evaluateStopGuard(ctx, await load(), "conv-agy-1", cleanStop)
      expect(dVerifyYours.action).toBe("allow")

      // 12. Interrupted stop (USER_CANCELED) never continues even during active Verify fixing.
      await appendEvent(ctx, await load(), { event: "verify_result", passed: false })
      const canceledProc = await f.run(["hook", "live", "Stop", "--agent", "antigravity"], {
        env,
        input: JSON.stringify({
          conversationId: "conv-agy-1",
          workspacePaths: [f.repo],
          fullyIdle: true,
          terminationReason: "USER_CANCELED",
          hookEventName: "Stop",
        }),
      })
      expect(canceledProc.code).toBe(0)
      expect(canceledProc.stdout.trim()).toBe("")
    } finally {
      await f.cleanup()
    }
  })

  test("before build start the planner stops only where its approval sends the build elsewhere", async () => {
    const f = await tmpRepo()
    try {
      const env = { ...f.env, ANTIGRAVITY_AGENT: "1", ANTIGRAVITY_CONVERSATION_ID: "conv-agy-h" }
      const cfgDir = join(f.home, ".qualitylayer")
      await mkdir(cfgDir, { recursive: true })
      const settings = (planHandover: "continue" | "fresh") =>
        writeFile(
          join(cfgDir, "config.json"),
          JSON.stringify({
            gateMode: "autonomous",
            answers: "terminal",
            approvals: "terminal",
            planHandover,
            secondOpinion: { enabled: false },
          }),
        )
      await settings("continue")
      const started = await f.run(["task", "start", "Handover boundary test", "--json"], { env })
      expect(started.code).toBe(0)
      const slug = (started.json as { task: string }).task
      await writePlanBody(f.repo, slug, TASK_PLAN, TASK_PLAN_AGENTS)
      expect((await f.run(["gate", "open", "plan", "--json"], { env })).code).toBe(0)

      const ctx = admitted(realCtx({ env, cwd: f.repo }))
      const repo = await resolveRepo(ctx)
      if (!repo.ok) throw new Error(repo.error.message)
      const task = await resolveTask(ctx, repo.data, slug)
      if (!task) throw new Error("task missing")
      expect(task.stage).toBe("implement")
      const cleanStop = { raw_event: "Stop", termination_reason: "NO_TOOL_CALL", fully_idle: true }
      const decide = async () =>
        (await evaluateStopGuard(ctx, task, "conv-agy-h", cleanStop)).action
      const pick = async (handover?: "continue" | "fresh" | "manual") => {
        const gate = await readGate(ctx, task)
        if (gate === null) throw new Error("gate missing")
        const { handover: _, ...rest } = gate
        await writeGate(ctx, task, handover === undefined ? rest : { ...rest, handover })
      }

      // Under `continue` the stop reply said "start implementation immediately": the guard keeps
      // the planner building, also once the approval's stop was shown to a chat that approves.
      await appendEvent(ctx, task, { event: "implement_stop_shown" })
      expect(await decide()).toBe("continue")
      // Approve ▾ › Choose where to build: the person starts the build from the App.
      await pick("manual")
      expect(await decide()).toBe("allow")
      // Settings prefer fresh, but this approval chose to continue in this session.
      await settings("fresh")
      await pick("continue")
      expect(await decide()).toBe("continue")
      // No pick: Settings' fresh handover sends the build to a fresh session.
      await pick(undefined)
      expect(await decide()).toBe("allow")
    } finally {
      await f.cleanup()
    }
  })

  test("a fresh build session outside the App is guarded from its first command, a session that only looks is not", async () => {
    const f = await tmpRepo()
    try {
      const as = (session: string) => ({ CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: session })
      const [planner, builder, asker, visitor] = ["b1", "b2", "b3", "b4"].map(
        (end) => `00000000-0000-4000-8000-0000000000${end}`,
      ) as [string, string, string, string]
      await mkdir(join(f.home, ".qualitylayer"), { recursive: true })
      await writeFile(
        join(f.home, ".qualitylayer", "config.json"),
        JSON.stringify({
          gateMode: "autonomous",
          answers: "terminal",
          approvals: "terminal",
          planHandover: "fresh",
          secondOpinion: { enabled: false },
        }),
      )
      const started = await f.run(["task", "start", "Fresh pickup", "--json"], { env: as(planner) })
      const slug = (started.json as { task: string }).task
      await writePlanBody(f.repo, slug, TASK_PLAN, TASK_PLAN_AGENTS)
      await f.run(["gate", "open", "plan", "--json"], { env: as(planner) })

      const folder = join(f.home, ".claude", "projects", "fixture")
      await mkdir(folder, { recursive: true })
      const asked = (session: string, content: string) =>
        writeFile(
          join(folder, `${session}.jsonl`),
          `${JSON.stringify({
            type: "user",
            uuid: `m-${session}`,
            sessionId: session,
            cwd: f.repo,
            timestamp: new Date().toISOString(),
            message: { role: "user", content },
          })}\n`,
        )
      const stop = async (session: string) =>
        (
          await f.run(["hook", "live"], {
            env: as(session),
            input: JSON.stringify({
              session_id: session,
              cwd: f.repo,
              hook_event_name: "Stop",
              background_tasks: [],
            }),
          })
        ).stdout.trim()

      // A session the task knows that nobody asked to build it.
      await asked(visitor, `Take over ${slug} with QualityLayer, but do not build it yet`)
      expect((await f.run(["task", "takeover", slug], { env: as(visitor) })).code).toBe(0)
      expect((await f.run(["next", "--task", slug], { env: as(visitor) })).code).toBe(0)

      // The build prompt as the App copies it, pasted.
      await asked(
        builder,
        `<pasted_content id="1">\nUse QualityLayer to implement the approved task ${slug}.\n</pasted_content>`,
      )
      await asked(asker, `Where does the QualityLayer task ${slug} stand?`)
      for (const session of [builder, asker])
        expect((await f.run(["next", "--task", slug, "--json"], { env: as(session) })).code).toBe(0)

      expect(await stop(builder)).toContain(CONTINUATION_MARKER)
      expect(await stop(asker)).toBe("")
      expect(await stop(visitor)).toBe("")
      // The planner handed the build over: its turn ends as before.
      expect(await stop(planner)).toBe("")
    } finally {
      await f.cleanup()
    }
  })

  test("an open question for the person in Implement is a boundary: the stop is allowed", async () => {
    const f = await tmpRepo()
    try {
      const env = { ...f.env, ANTIGRAVITY_AGENT: "1", ANTIGRAVITY_CONVERSATION_ID: "conv-agy-q" }
      const cfgDir = join(f.home, ".qualitylayer")
      await mkdir(cfgDir, { recursive: true })
      await writeFile(
        join(cfgDir, "config.json"),
        JSON.stringify({
          gateMode: "autonomous",
          answers: "terminal",
          approvals: "terminal",
          secondOpinion: { enabled: false },
        }),
      )
      const started = await f.run(["task", "start", "Question boundary test", "--json"], { env })
      expect(started.code).toBe(0)
      const slug = (started.json as { task: string }).task
      await writePlanBody(f.repo, slug, TASK_PLAN, TASK_PLAN_AGENTS)
      expect((await f.run(["gate", "open", "plan", "--json"], { env })).code).toBe(0)
      expect((await f.run(["build", "start", "--json"], { env })).code).toBe(0)

      const ctx = admitted(realCtx({ env, cwd: f.repo }))
      const repo = await resolveRepo(ctx)
      if (!repo.ok) throw new Error(repo.error.message)
      const task = await resolveTask(ctx, repo.data, slug)
      if (!task) throw new Error("task missing")
      const cleanStop = { raw_event: "Stop", termination_reason: "NO_TOOL_CALL", fully_idle: true }

      expect((await evaluateStopGuard(ctx, task, "conv-agy-q", cleanStop)).action).toBe("continue")
      const asked = await showQuestion(ctx, task, {
        id: "export-format",
        question: "Which export format?",
        choices: ["Plain text", "Rich text"],
        recommended: 0,
      })
      expect(asked.ok).toBe(true)
      // In the App the question waits while the build goes on, so the guard still keeps it moving.
      const inApp = await evaluateStopGuard(
        ctx,
        { ...task, answers: "app" },
        "conv-agy-q",
        cleanStop,
      )
      expect(inApp.action).toBe("continue")
      expect(task.answers).toBe("terminal")
      const waiting = await evaluateStopGuard(ctx, task, "conv-agy-q", cleanStop)
      expect(waiting).toEqual({ action: "allow", reason: "boundary-or-wait" })
    } finally {
      await f.cleanup()
    }
  })

  test("Cursor's beforeSubmitPrompt hook starts a new turn: a side question lasts one turn", async () => {
    const f = await tmpRepo()
    try {
      const session = "00000000-0000-4000-8000-0000000000c1"
      const env = { ...f.env, CURSOR_AGENT: "1", CURSOR_CONVERSATION_ID: session }
      const cfgDir = join(f.home, ".qualitylayer")
      await mkdir(cfgDir, { recursive: true })
      await writeFile(
        join(cfgDir, "config.json"),
        JSON.stringify({
          gateMode: "autonomous",
          answers: "terminal",
          approvals: "terminal",
          secondOpinion: { enabled: false },
        }),
      )
      const started = await f.run(["task", "start", "Cursor turn test", "--json"], { env })
      expect(started.code).toBe(0)
      const slug = (started.json as { task: string }).task
      await writePlanBody(f.repo, slug, TASK_PLAN, TASK_PLAN_AGENTS)
      expect((await f.run(["gate", "open", "plan", "--json"], { env })).code).toBe(0)
      expect((await f.run(["build", "start", "--json"], { env })).code).toBe(0)

      const ctx = admitted(realCtx({ env, cwd: f.repo }))
      const repo = await resolveRepo(ctx)
      if (!repo.ok) throw new Error(repo.error.message)
      const task = await resolveTask(ctx, repo.data, slug)
      if (!task) throw new Error("task missing")
      const cleanStop = { conversation_id: session, status: "completed" }
      const prompt = async (words: string) => {
        const sent = await f.run(["hook", "prompt", "beforeSubmitPrompt", "--agent", "cursor"], {
          env,
          input: JSON.stringify({
            conversation_id: session,
            session_id: session,
            hook_event_name: "beforeSubmitPrompt",
            prompt: words,
            workspace_roots: [f.repo],
          }),
        })
        expect(sent.code).toBe(0)
        // Cursor reads only `continue` here; no context lines.
        expect(JSON.parse(sent.stdout.trim())).toEqual({ continue: true })
      }

      await prompt("Why did you pick that file name?")
      expect((await evaluateStopGuard(ctx, task, session, cleanStop)).reason).toBe(
        "person-question",
      )
      await prompt("ok")
      expect((await evaluateStopGuard(ctx, task, session, cleanStop)).action).toBe("continue")
    } finally {
      await f.cleanup()
    }
  })
})
