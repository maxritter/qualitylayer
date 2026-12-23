// Claude Code's own picker and the person's own words, from the built binary. `hook ask` (the
// PreToolUse hook for AskUserQuestion) denies the picker while the build runs and says nothing
// otherwise. `hook prompt` keeps each session's last message; with it, `gate decide approve
// --asked "<their words>"` is accepted without a terminal when the words are in that message, and
// refused otherwise. Temp repository, temp HOME.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { markViewing } from "../../src/core/conversation/approvals.ts"
import { buildRoute } from "../../src/core/next/implement.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { bindSession, keyOf } from "../../src/core/task/binding.ts"
import { chatQuestions } from "../../src/core/task/chat-questions.ts"
import {
  appendEvent,
  createTask,
  loadTask,
  patchReadme,
  type Task,
} from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { runInAgent } from "../helpers/agentProcess.ts"
import { world } from "../helpers/lastingWorld.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

setDefaultTimeout(60_000)

let repo: TmpRepo
let ctx: Ctx

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  repo.env.CLAUDE_CODE_SESSION_ID = "abc"
  await runAgent(repo, "add a --version flag to the cli", { gate: leaveAtPlan })
  ctx = realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })
}, 120_000)

afterAll(() => repo?.cleanup())

async function onlyTask(): Promise<Task> {
  const found = await resolveRepo(ctx)
  if (!found.ok) throw new Error("no repo")
  const [path] = await Array.fromAsync(
    new Bun.Glob("docs/plans/*/").scan({ cwd: repo.repo, onlyFiles: false }),
  )
  const slug = (path as string).split("/")[2] as string
  const loaded = await loadTask(ctx, found.data, slug)
  if (loaded === null) throw new Error("no task")
  return loaded
}

const hook = async (sub: string, payload: Record<string, unknown>) => {
  if (
    sub === "prompt" &&
    typeof payload.session_id === "string" &&
    typeof payload.prompt === "string"
  ) {
    const folder = realpathSync(repo.repo).replace(/[^a-zA-Z0-9]/g, "-")
    await Bun.write(
      join(repo.home, ".claude", "projects", folder, `${payload.session_id}.jsonl`),
      JSON.stringify({
        type: "user",
        sessionId: payload.session_id,
        timestamp: new Date().toISOString(),
        message: { role: "user", content: payload.prompt },
      }),
    )
  }
  return repo.run(["hook", sub], { input: JSON.stringify({ cwd: repo.repo, ...payload }) })
}

describe("hook ask: Claude Code's picker during a build", () => {
  test("Terminal build guard admits only an existing current prerequisite; new needs defer", async () => {
    const isolated = await tmpRepo()
    try {
      isolated.env.CLAUDE_CODE_SESSION_ID = "guard-session"
      const at = realCtx({ env: isolated.env, cwd: isolated.repo })
      const ref = await resolveRepo(at)
      if (!ref.ok) throw new Error("fixture repo missing")
      const { createTask } = await import("../../src/core/task/store.ts")
      const { bindSession } = await import("../../src/core/task/binding.ts")
      const task = await createTask(at, ref.data, "Guard current prompts", { answers: "terminal" })
      await bindSession(at, task)
      const ask = (input: unknown) =>
        isolated.run(["hook", "ask"], {
          input: JSON.stringify({
            session_id: "guard-session",
            cwd: isolated.repo,
            tool_name: "AskUserQuestion",
            tool_input: input,
          }),
        })
      const need = await isolated.run([
        "need",
        "A service login. It requires a person.",
        "--for",
        "T1",
        "--kind",
        "login",
      ])
      expect(need.code).toBe(0)
      const ready = need.json.chat_questions as { calls: unknown[] }
      expect(ready.calls).toHaveLength(1)
      await patchReadme(at, task, { stage: "implement" })
      expect((await ask(ready.calls[0])).stdout).toBe("")
      const deferred = await isolated.run([
        "need",
        "A second service account. It requires a person.",
        "--for",
        "T2",
        "--kind",
        "account",
      ])
      expect(deferred.code).toBe(0)
      expect(deferred.json).toMatchObject({ need: "T2", state: "open", deferred_until: "verify" })
      expect(deferred.json.chat_questions).toBeUndefined()
      expect(
        (await ask({ questions: [{ question: "Can I do unrelated work?" }] })).json,
      ).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } })
      const { openQuestion } = await import("../../src/core/task/question.ts")
      const current = await openQuestion(at, task)
      if (!current) throw new Error("current need question missing")
      await isolated.run(["question", "cancel", "--id", current.id])
      expect((await ask(ready.calls[0])).json).toMatchObject({
        hookSpecificOutput: { permissionDecision: "deny" },
      })
    } finally {
      isolated.cleanup()
    }
  })
  test("allows it outside the build, saying nothing", async () => {
    const heard = await hook("ask", { tool_name: "AskUserQuestion", session_id: "abc" })
    expect(heard.code).toBe(0)
    expect(heard.stdout.trim()).toBe("")
  })

  test("denies it while the task is in Implement or Verify, with the reason the agent reads", async () => {
    const task = await onlyTask()
    for (const stage of ["implement", "verify"]) {
      await patchReadme(ctx, task, { stage })
      const heard = await hook("ask", { tool_name: "AskUserQuestion", session_id: "abc" })
      expect(heard.code).toBe(0)
      expect(JSON.parse(heard.stdout)).toEqual({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason:
            "The build runs unattended: decide yourself and say why in the agents' file. What can wait is a `qualitylayer need`; the person sees it in their review at Verify. Only when nothing but the person can do it (a push, a deploy, their account) and it cannot wait for their review, send one `qualitylayer question ask` and do not wait for the answer: go on with everything that does not depend on it and take the answer when it comes.",
        },
      })
    }
    await patchReadme(ctx, task, { stage: "plan" })
  })

  test("the build choice the approval's reply handed out goes through until a build starts", async () => {
    const task = await onlyTask()
    const { chatQuestions } = await import("../../src/core/task/chat-questions.ts")
    const { appendEvent } = await import("../../src/core/task/store.ts")
    const [call] = (await chatQuestions(ctx, [buildRoute()], { agent: "claude-code" })).calls
    const ask = () =>
      hook("ask", { tool_name: "AskUserQuestion", session_id: "abc", tool_input: call })
    await patchReadme(ctx, task, { stage: "implement", answers: "terminal", approvals: "terminal" })
    try {
      // Before the stop was shown, nothing was handed out: the build guard stands.
      expect((await ask()).json).toMatchObject({
        hookSpecificOutput: { permissionDecision: "deny" },
      })
      await appendEvent(ctx, task, { event: "implement_stop_shown" })
      const heard = await ask()
      expect(heard.code).toBe(0)
      expect(heard.stdout.trim()).toBe("")
      // Any other question is still refused.
      expect(
        (await hook("ask", { tool_name: "AskUserQuestion", session_id: "abc" })).json,
      ).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } })
    } finally {
      await patchReadme(ctx, task, { stage: "plan", answers: "app", approvals: "app" })
    }
  })

  test("the handed-out build choice recommends what the approval picked, as its reply does", async () => {
    const task = await onlyTask()
    const { buildRoute } = await import("../../src/core/next/implement.ts")
    const gatePath = join(task.runtimeDir, "gate.json")
    const before = (await ctx.fs.exists(gatePath)) ? await ctx.fs.readFile(gatePath) : null
    const callOf = async (handover: "continue" | "fresh") =>
      (await chatQuestions(ctx, [buildRoute(handover)], { agent: "claude-code" })).calls[0]
    const ask = async (handover: "continue" | "fresh") =>
      hook("ask", {
        tool_name: "AskUserQuestion",
        session_id: "abc",
        tool_input: await callOf(handover),
      })
    await patchReadme(ctx, task, { stage: "implement", answers: "terminal", approvals: "terminal" })
    try {
      await appendEvent(ctx, task, { event: "implement_stop_shown" })
      await ctx.fs.atomicWrite(
        gatePath,
        JSON.stringify({
          id: "g-fresh",
          target: "01-plan.md",
          opened: 1,
          decision: "approved",
          settled: true,
          handover: "fresh",
        }),
      )
      expect((await ask("fresh")).stdout.trim()).toBe("")
      expect((await ask("continue")).json).toMatchObject({
        hookSpecificOutput: { permissionDecision: "deny" },
      })
    } finally {
      if (before === null) await ctx.fs.remove(gatePath)
      else await ctx.fs.atomicWrite(gatePath, before)
      await patchReadme(ctx, task, { stage: "plan", answers: "app", approvals: "app" })
    }
  })

  test("all four native picker tools retain the build guard", async () => {
    const task = await onlyTask()
    await patchReadme(ctx, task, { stage: "implement" })
    try {
      for (const tool_name of ["AskUserQuestion", "request_user_input", "question", "ql_ask"]) {
        expect((await hook("ask", { tool_name, session_id: "abc" })).json).toMatchObject({
          hookSpecificOutput: { permissionDecision: "deny" },
        })
      }
    } finally {
      await patchReadme(ctx, task, { stage: "plan" })
    }
  })

  test("another session and a missing session are never restricted by this checkout's build", async () => {
    const task = await onlyTask()
    for (const stage of ["implement", "verify"]) {
      await patchReadme(ctx, task, { stage })
      for (const session_id of ["unrelated-conversation", "", undefined]) {
        const heard = await hook("ask", { tool_name: "AskUserQuestion", session_id })
        expect(heard.code).toBe(0)
        expect(heard.stdout.trim()).toBe("")
      }
    }
    await patchReadme(ctx, task, { stage: "plan" })
  })

  test("ordinary tool activity cannot enroll an unrelated session or give its mod another task", async () => {
    const task = await onlyTask()
    await patchReadme(ctx, task, { stage: "implement" })
    const sessionFile = join(task.runtimeDir, "session.json")
    const original = await Bun.file(sessionFile).text()
    const heartbeat = { ...JSON.parse(original), heartbeat: Date.now() - 60_000 }
    await Bun.write(sessionFile, JSON.stringify(heartbeat))
    const before = await Bun.file(sessionFile).text()
    const outsider = "ordinary-claude-conversation"
    const heard = await repo.run(["hook", "activity"], {
      env: { CLAUDE_CODE_SESSION_ID: outsider, QUALITYLAYER_TASK: task.slug },
      input: JSON.stringify({
        cwd: repo.repo,
        session_id: outsider,
        hook_event_name: "PostToolUse",
        tool_name: "Read",
      }),
    })
    expect(heard.code).toBe(0)
    expect(heard.stdout.trim()).toBe("")
    expect((await repo.run(["status", "--session", outsider])).json.task).toBeNull()
    expect(await Bun.file(sessionFile).text()).toBe(before)
    await repo.run(["validate", "missing-independent-artifact.md"], {
      env: { CLAUDE_CODE_SESSION_ID: "independent-artifact-reader" },
    })
    expect(
      (await repo.run(["status", "--session", "independent-artifact-reader"])).json.task,
    ).toBeNull()
    await Bun.write(sessionFile, original)
    await patchReadme(ctx, task, { stage: "plan" })
  })

  test("a binding made only by hooks cannot leak into the mod or picker guard", async () => {
    const task = await onlyTask()
    await patchReadme(ctx, task, { stage: "implement" })
    const sessions = join(dirname(dirname(task.runtimeDir)), "sessions")
    const outsider = "legacy-hook-only-conversation"
    await Bun.write(
      join(sessions, `${keyOf(outsider)}.json`),
      JSON.stringify({ slug: task.slug, at: Date.now() }),
    )
    expect((await repo.run(["status", "--session", outsider])).json.task).toBeNull()
    expect(
      (await hook("ask", { tool_name: "AskUserQuestion", session_id: outsider })).stdout.trim(),
    ).toBe("")
    const ownerFile = join(task.runtimeDir, "live", "owner.json")
    const callFile = join(task.runtimeDir, "live", "cli.json")
    const actualOwner = (await Bun.file(ownerFile).exists())
      ? await Bun.file(ownerFile).text()
      : null
    const actualCall = await Bun.file(callFile).text()
    const passiveAt = Date.now()
    await Bun.write(ownerFile, JSON.stringify({ key: keyOf(outsider), at: passiveAt }))
    await Bun.write(
      callFile,
      JSON.stringify({ command: "validate independent-artifact.md", at: passiveAt }),
    )
    expect((await repo.run(["status", "--session", outsider])).json.task).toBeNull()
    expect(
      (await hook("ask", { tool_name: "AskUserQuestion", session_id: outsider })).stdout.trim(),
    ).toBe("")
    if (actualOwner !== null) await Bun.write(ownerFile, actualOwner)
    else await ctx.fs.remove(ownerFile)
    await Bun.write(callFile, actualCall)
    await repo.run(["question", "poll"])
    const recordedCall = await Bun.file(callFile).json()
    await Bun.write(ownerFile, JSON.stringify({ key: keyOf("abc"), at: recordedCall.at }))
    expect((await repo.run(["status", "--session", "abc"])).json.task).toMatchObject({
      slug: task.slug,
    })
    expect(
      JSON.parse((await hook("ask", { tool_name: "AskUserQuestion", session_id: "abc" })).stdout)
        .hookSpecificOutput.permissionDecision,
    ).toBe("deny")
    await patchReadme(ctx, task, { stage: "plan" })
  })

  test("a payload that is not JSON fails nothing", async () => {
    const heard = await repo.run(["hook", "ask"], { input: "not json" })
    expect(heard.code).toBe(0)
    expect(heard.stdout.trim()).toBe("")
  })
})

describe("--asked: the agent records what the person asked for in their own words", () => {
  test("refused with no message kept for the session, and with words that are not in it", async () => {
    const args = ["gate", "decide", "approve", "--asked", "approve the plan"]
    const [none] = await runInAgent(repo, [{ args }], {
      env: { CLAUDE_CODE_SESSION_ID: "never-spoke" },
    })
    expect(none?.json.ok).toBe(false)
    expect(JSON.stringify(none?.json)).toContain(
      "do not quote again: ask them to answer in the App and run `qualitylayer next`.",
    )
    await hook("prompt", { session_id: "abc", prompt: "Looks fine, but wait for the review first" })
    const [other] = await runInAgent(repo, [{ args }])
    expect(other?.json.ok).toBe(false)
    expect(JSON.stringify(other?.json)).toContain("ask them to answer in the App")
    // The message is kept where the task's runtime lives, and only the last one.
    const kept = JSON.parse(
      await Bun.file(join((await onlyTask()).runtimeDir, "prompt-abc.json")).text(),
    )
    expect(kept.prompt).toBe("Looks fine, but wait for the review first")
  })

  test("accepted when the words are in the person's last message, and the gate says so", async () => {
    await hook("prompt", {
      session_id: "abc",
      prompt: "Great work. Please approve the Plan for me.",
    })
    const args = ["gate", "decide", "approve", "--asked", "please approve the plan for me"]
    const [approved] = await runInAgent(repo, [{ args }])
    expect(approved?.json).toMatchObject({ ok: true, decision: "approved" })
    const gate = JSON.parse(await Bun.file(join((await onlyTask()).runtimeDir, "gate.json")).text())
    expect(gate).toMatchObject({
      decision: "approved",
      by: "chat",
      asked: "please approve the plan for me",
    })
    // Asked again once the person decided (here in this chat, as in the App): the reply names the move.
    const again = await repo.run(["gate", "decide", "approve", "--asked", "approve it"])
    expect(again.json).toMatchObject({
      ok: true,
      decided: "approved",
      then: "qualitylayer next",
    })
    expect(again.json.message).toContain("is already approved")
  })
})

function startHook(
  cwd: string,
  env: Record<string, string>,
  payload: unknown,
  args: string[] = ["ask"],
) {
  const module = new URL("../../src/cli/commands/hook.ts", import.meta.url).href
  const context = new URL("../../src/ctx.ts", import.meta.url).href
  return Bun.spawn(
    [
      process.execPath,
      "-e",
      `import {hookCmd} from ${JSON.stringify(module)}; import {realCtx} from ${JSON.stringify(context)}; process.exitCode=await hookCmd(realCtx(),${JSON.stringify(args)});`,
    ],
    { cwd, env, stdin: new Blob([JSON.stringify(payload)]), stdout: "pipe", stderr: "pipe" },
  )
}

const BUILD_REFUSAL =
  "The build runs unattended: decide yourself and say why in the agents' file. What can wait is a `qualitylayer need`; the person sees it in their review at Verify. Only when nothing but the person can do it (a push, a deploy, their account) and it cannot wait for their review, send one `qualitylayer question ask` and do not wait for the answer: go on with everything that does not depend on it and take the answer when it comes."

/**
 * Each agent's own question tool as its hook hands it over: Claude Code, Pi and OpenCode through
 * `hook ask`, Codex, Grok, Copilot and Antigravity through their PreToolUse `hook live` (Copilot and
 * Antigravity in their camelCase payloads, each read in its own deny shape).
 */
const PICKER_HOOKS: {
  agent: string
  args: string[]
  payload: (session: string, cwd: string) => Record<string, unknown>
  denial: (output: Record<string, unknown>) => unknown
}[] = [
  ...(
    [
      ["claude-code", "AskUserQuestion"],
      ["pi", "ql_ask"],
      ["opencode", "question"],
    ] as const
  ).map(([agent, tool]) => ({
    agent,
    args: ["ask"],
    payload: (session: string, cwd: string) => ({
      cwd,
      session_id: session,
      hook_event_name: "PreToolUse",
      tool_use_id: "call",
      tool_name: tool,
      tool_input: { questions: [] },
    }),
    denial: (output: Record<string, unknown>) => output.hookSpecificOutput,
  })),
  {
    agent: "codex",
    args: ["live"],
    payload: (session, cwd) => ({
      cwd,
      session_id: session,
      turn_id: "turn",
      hook_event_name: "PreToolUse",
      tool_use_id: "call",
      tool_name: "request_user_input",
      tool_input: { questions: [] },
    }),
    denial: (output) => output.hookSpecificOutput,
  },
  {
    agent: "grok",
    args: ["live", "PreToolUse", "--agent", "grok"],
    payload: (session, cwd) => ({
      cwd,
      session_id: session,
      hook_event_name: "pre_tool_use",
      tool_name: "ask_user_question",
      tool_input: { questions: [] },
    }),
    denial: (output) => output.hookSpecificOutput,
  },
  {
    agent: "copilot",
    args: ["live", "preToolUse", "--agent", "copilot"],
    payload: (session, cwd) => ({
      sessionId: session,
      timestamp: 1793607935435,
      cwd,
      toolName: "ask_user",
      toolArgs: { message: "Which colour?" },
    }),
    denial: (output) => output,
  },
  {
    // Antigravity's `ask_question` through its PreToolUse hook (`toolCall`), refused with a decision.
    agent: "antigravity",
    args: ["live", "PreToolUse", "--agent", "antigravity"],
    payload: (session, cwd) => ({
      toolCall: { id: "call", name: "ask_question", args: { questions: [] } },
      stepIdx: 4,
      conversationId: session,
      workspacePaths: [cwd],
      hookEventName: "PreToolUse",
      cwd,
    }),
    denial: (output) => ({
      permissionDecision: output.decision,
      permissionDecisionReason: output.reason,
    }),
  },
]

for (const picker of PICKER_HOOKS)
  test(`${picker.agent}: its own question tool is refused in Implement and Verify, and goes through before`, async () => {
    const w = await world()
    try {
      const repo = await w.repo(`picker-${picker.agent}`)
      const task = await repo.task("Build without asking")
      const session = `picker-${picker.agent}-session`
      const bindings = join(w.home, "projects", task.repoId, "sessions")
      await repo.ctx.fs.mkdir(bindings)
      await repo.ctx.fs.atomicWrite(
        join(bindings, `${keyOf(session)}.json`),
        JSON.stringify({ slug: task.slug, source: "workflow", at: Date.now() }),
      )
      const env = {
        PATH: process.env.PATH ?? "",
        HOME: join(w.root, "home"),
        QUALITYLAYER_HOME: w.home,
      }
      const heard = async (stage: string) => {
        await patchReadme(repo.ctx, task, { stage })
        const child = startHook(repo.dir, env, picker.payload(session, repo.dir), picker.args)
        try {
          expect(await child.exited).toBe(0)
          return (await new Response(child.stdout).text()).trim()
        } finally {
          if (child.exitCode === null) child.kill()
          await child.exited
        }
      }
      for (const stage of ["implement", "verify"]) {
        const told = await heard(stage)
        expect(picker.denial(JSON.parse(told) as Record<string, unknown>)).toMatchObject({
          permissionDecision: "deny",
          permissionDecisionReason: BUILD_REFUSAL,
        })
      }
      for (const stage of ["plan"]) expect(await heard(stage)).not.toContain("deny")
    } finally {
      await w.cleanup()
    }
  })

for (const stage of ["implement", "verify"]) {
  test(`hook ask retains the unattended ${stage} denial`, async () => {
    const w = await world()
    try {
      const repo = await w.repo(`ask-${stage}`)
      const task = await repo.task("Build without asking")
      await patchReadme(repo.ctx, task, { stage })
      const session = `session-${stage}`
      const bindings = join(w.home, "projects", task.repoId, "sessions")
      await repo.ctx.fs.mkdir(bindings)
      await repo.ctx.fs.atomicWrite(
        join(bindings, `${keyOf(session)}.json`),
        JSON.stringify({ slug: task.slug, source: "workflow", at: Date.now() }),
      )
      const env = {
        PATH: process.env.PATH ?? "",
        HOME: join(w.root, "home"),
        QUALITYLAYER_HOME: w.home,
      }
      const child = startHook(repo.dir, env, {
        cwd: repo.dir,
        session_id: session,
        tool_use_id: "call",
        tool_name: "AskUserQuestion",
        tool_input: { questions: [] },
      })
      try {
        expect(await child.exited).toBe(0)
        expect(JSON.parse(await new Response(child.stdout).text())).toMatchObject({
          hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny" },
        })
      } finally {
        if (child.exitCode === null) child.kill()
        await child.exited
      }
    } finally {
      await w.cleanup()
    }
  })
}

test("hook ask returns original questions and all App answers together", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-hook-ask-"))
  const home = join(root, "ql")
  mkdirSync(home)
  const env = { PATH: process.env.PATH ?? "", HOME: root, QUALITYLAYER_HOME: home }
  const ctx = realCtx({ cwd: root, env })
  const session = "picker-session"
  const questions = [
    { header: "Colour", question: "Which colour?", options: [{ label: "Blue" }, { label: "Red" }] },
    { header: "Name", question: "What name?", options: [{ label: "One" }, { label: "Two" }] },
  ]
  await markViewing(ctx, "claude-code", session)
  const child = startHook(root, env, {
    cwd: root,
    session_id: session,
    tool_use_id: "call-1",
    tool_name: "AskUserQuestion",
    tool_input: { questions },
  })
  const timer = setInterval(() => void markViewing(ctx, "claude-code", session), 100)
  try {
    const folder = join(home, "pickers", `claude-code-${keyOf(session)}`)
    let names: string[] = []
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline && !names.length) {
      try {
        names = readdirSync(join(folder, "pending"))
      } catch {}
      if (!names.length) await Bun.sleep(25)
    }
    expect(names).toHaveLength(1)
    const name = names[0] as string
    const stored = JSON.parse(readFileSync(join(folder, "pending", name), "utf8"))
    mkdirSync(join(folder, "decisions"), { recursive: true })
    writeFileSync(
      join(folder, "decisions", name),
      JSON.stringify({
        callId: stored.callId,
        answers: { "call-1:0": ["Blue"], "call-1:1": ["My own name"] },
      }),
    )
    expect(await child.exited).toBe(0)
    expect(JSON.parse(await new Response(child.stdout).text())).toEqual({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "allow",
        updatedInput: {
          questions,
          answers: { "Which colour?": "Blue", "What name?": "My own name" },
        },
      },
    })
  } finally {
    clearInterval(timer)
    if (child.exitCode === null) child.kill()
    await child.exited
    rmSync(root, { recursive: true, force: true })
  }
}, 10_000)

test("Pi ql_ask allows the build question even when optional header is omitted", async () => {
  const local = await tmpRepo()
  try {
    local.env.QUALITYLAYER_AGENT = "pi"
    local.env.PI_SESSION_ID = "pi-build-route"
    const localCtx = realCtx({ env: local.env, cwd: local.repo })
    const ref = await resolveRepo(localCtx)
    if (!ref.ok) throw new Error(ref.error.message)
    const task = await createTask(localCtx, ref.data, "Pi build route", {
      answers: "terminal",
      approvals: "terminal",
    })
    await bindSession(localCtx, task)
    await patchReadme(localCtx, task, { stage: "implement" })
    await appendEvent(localCtx, task, { event: "implement_stop_shown" })
    const ready = await chatQuestions(localCtx, [buildRoute()], { agent: "pi" })
    const fullCall = ready.calls[0] as { questions: Record<string, unknown>[] }
    const withoutHeader = {
      questions: fullCall.questions.map(({ header: _header, ...rest }) => rest),
    }
    const allowed = await local.run(["hook", "ask"], {
      input: JSON.stringify({
        cwd: local.repo,
        session_id: "pi-build-route",
        hook_event_name: "PreToolUse",
        tool_use_id: "call-build-route",
        tool_name: "ql_ask",
        tool_input: withoutHeader,
      }),
    })
    expect(allowed.stdout.trim()).toBe("")
  } finally {
    local.cleanup()
  }
})
