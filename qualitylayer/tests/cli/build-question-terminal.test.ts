// A build question with answers given in the agent's chat. In Implement and Verify
// `question ask` hands the agent its picker call with the build's own instruction (ask once, go on,
// never end the turn on it), and the guard of each agent's question tool lets exactly that call
// through: the build's one question, a batch, a need's question and Verify's exit question, none of
// which holds the build. Any other picker call is still refused, and asking again returns a
// different reply. Source modules, temp home, real git.

import { afterAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import {
  BUILD_ALREADY_IN_CHAT,
  BUILD_ASKED_IN_CHAT,
  questionCmd,
} from "../../src/cli/commands/question.ts"
import { sessionVariables } from "../../src/core/agents/detect.ts"
import type { NativeAgent } from "../../src/core/agents/ids.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { answerQuestion } from "../../src/core/task/question.ts"
import { createTask, patchReadme, type Task } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { type World, world } from "../helpers/lastingWorld.ts"

const worlds: World[] = []
afterAll(async () => {
  for (const w of worlds) await w.cleanup()
})

/** `hook <args>` from the source, with the payload on stdin; what it printed. */
async function hook(
  cwd: string,
  env: Record<string, string>,
  payload: unknown,
  args: string[],
): Promise<string> {
  const module = new URL("../../src/cli/commands/hook.ts", import.meta.url).href
  const context = new URL("../../src/ctx.ts", import.meta.url).href
  const child = Bun.spawn(
    [
      process.execPath,
      "-e",
      `import {hookCmd} from ${JSON.stringify(module)}; import {realCtx} from ${JSON.stringify(context)}; process.exitCode=await hookCmd(realCtx(),${JSON.stringify(args)});`,
    ],
    { cwd, env, stdin: new Blob([JSON.stringify(payload)]), stdout: "pipe", stderr: "pipe" },
  )
  try {
    expect(await child.exited).toBe(0)
    return (await new Response(child.stdout).text()).trim()
  } finally {
    if (child.exitCode === null) child.kill()
    await child.exited
  }
}

type Picker = {
  agent: NativeAgent
  tool: string
  args: string[]
  payload: (session: string, cwd: string, input: unknown) => Record<string, unknown>
}

const claudeShaped = (agent: NativeAgent, tool: string, args: string[]): Picker => ({
  agent,
  tool,
  args,
  payload: (session, cwd, input) => ({
    cwd,
    session_id: session,
    hook_event_name: "PreToolUse",
    tool_use_id: "call",
    tool_name: tool,
    tool_input: input,
  }),
})

/** Each agent's own question tool as its PreToolUse hook hands it over. */
const PICKERS: Picker[] = [
  claudeShaped("claude-code", "AskUserQuestion", ["ask"]),
  claudeShaped("pi", "ql_ask", ["ask"]),
  claudeShaped("opencode", "question", ["ask"]),
  {
    ...claudeShaped("codex", "request_user_input", ["live"]),
    payload: (session, cwd, input) => ({
      cwd,
      session_id: session,
      turn_id: "turn",
      hook_event_name: "PreToolUse",
      tool_use_id: "call",
      tool_name: "request_user_input",
      tool_input: input,
    }),
  },
  {
    agent: "grok",
    tool: "ask_user_question",
    args: ["live", "PreToolUse", "--agent", "grok"],
    payload: (session, cwd, input) => ({
      cwd,
      session_id: session,
      hook_event_name: "pre_tool_use",
      tool_name: "ask_user_question",
      tool_input: input,
    }),
  },
  {
    agent: "copilot",
    tool: "ask_user",
    args: ["live", "preToolUse", "--agent", "copilot"],
    payload: (session, cwd, input) => ({
      sessionId: session,
      timestamp: 1793607935435,
      cwd,
      toolName: "ask_user",
      toolArgs: input,
    }),
  },
  {
    agent: "antigravity",
    tool: "ask_question",
    args: ["live", "PreToolUse", "--agent", "antigravity"],
    payload: (session, cwd, input) => ({
      toolCall: { id: "call", name: "ask_question", args: input },
      stepIdx: 4,
      conversationId: session,
      workspacePaths: [cwd],
      hookEventName: "PreToolUse",
      cwd,
    }),
  },
]

const question = (id: string) =>
  JSON.stringify({
    id,
    question: `Push the release tag now (${id})?`,
    why: "Only you can push.",
    choices: ["Push it", "Leave it for Review"],
    recommended: 1,
  })

type Reply = {
  status?: string
  then_do: string
  chat_questions: { tool?: string; calls: unknown[] }
}

/** A task whose questions are asked in `picker.agent`'s chat, bound to `session`. */
async function fixture(picker: Picker, session: string, named = true) {
  const w = await world()
  worlds.push(w)
  const repo = await w.repo(`chat-${picker.agent}`)
  const base = {
    PATH: process.env.PATH ?? "",
    HOME: join(w.root, "home"),
    QUALITYLAYER_HOME: w.home,
    QUALITYLAYER_NO_COCKPIT: "1",
    QUALITYLAYER_NO_BROWSER: "1",
  }
  const task = await createTask(repo.ctx, repo.ref, "Build and ask once", { answers: "terminal" })
  const bindings = join(w.home, "projects", task.repoId, "sessions")
  await repo.ctx.fs.mkdir(bindings)
  await repo.ctx.fs.atomicWrite(
    join(bindings, `${keyOf(session)}.json`),
    JSON.stringify({ slug: task.slug, source: "workflow", at: Date.now() }),
  )
  const variable = sessionVariables(picker.agent)[0]
  // The agent's own command: its name, and its session where it hands one to its commands.
  const cli = realCtx({
    cwd: repo.dir,
    env: {
      ...base,
      QUALITYLAYER_AGENT: picker.agent,
      ...(named && variable ? { [variable]: session } : { QUALITYLAYER_TASK: task.slug }),
    },
  })
  const ask = async (...args: string[]): Promise<Reply> => {
    const reply = await questionCmd(cli, ["ask", ...args])
    if (!reply.ok) throw new Error(reply.error.message)
    return reply.data as Reply
  }
  const heard = (input: unknown) =>
    hook(repo.dir, base, picker.payload(session, repo.dir, input), picker.args)
  const stage = (to: string) => patchReadme(repo.ctx, task, { stage: to })
  return { cli, task, ask, heard, stage, ctx: repo.ctx }
}

const exitRecord = (task: Task, id: string) =>
  Bun.write(
    join(task.runtimeDir, "verify-exit.json"),
    JSON.stringify({
      schema: 1,
      id,
      reason: "fix_cap",
      at: Date.now(),
      iteration: 3,
      seen: 0,
      rounds: { done: 2, allowed: 2 },
      fixable: true,
      items: [{ id: "p1", source: "judgement", text: "The flag prints the version" }],
      total: 1,
    }),
  )

/** An open need of card `card`, as `qualitylayer need` records it. */
const needRecord = (task: Task, card: string) =>
  Bun.write(
    join(task.runtimeDir, "needs.json"),
    JSON.stringify({
      needs: [
        {
          for: card,
          what: "The staging API key",
          why: "The upload test calls staging.",
          kind: "secret",
          check: "STAGING_API_KEY",
          steps: [],
          place: null,
          ignored: false,
          state: "open",
          opened: Date.now(),
          waiting: null,
          set: null,
          reopened: null,
          resolved: null,
          told: false,
        },
      ],
    }),
  )

describe("a build question asked in the agent's chat", () => {
  for (const picker of PICKERS)
    test(`${picker.agent}: the reply goes on with the build, its picker call passes the guard, and a retry says something else`, async () => {
      const session = `chat-${picker.agent}-session`
      const f = await fixture(picker, session)
      for (const stage of ["implement", "verify"]) {
        await f.stage(stage)
        const id = `push-${stage}`
        const first = await f.ask(question(id))
        expect(first.status).toBe("asked_in_chat")
        expect(first.then_do).toStartWith(
          "Go on with everything that does not depend on the answer.",
        )
        expect(first.then_do).toContain(
          "pass chat_questions.calls unchanged to the named picker once",
        )
        expect(first.then_do).toContain("read the full question ask reply with --json")
        expect(first.then_do).toContain("show chat_questions.fallback.calls")
        expect(first.chat_questions.tool).toBe(picker.tool)
        expect(first.chat_questions.calls).toHaveLength(1)
        // Following the reply: the picker call it handed out is not refused.
        expect(await f.heard(first.chat_questions.calls[0])).not.toContain("deny")
        if (picker.agent === "claude-code" && stage === "verify") {
          const issued = first.chat_questions.calls[0] as { questions: { header: string }[] }
          const reconstructed = {
            questions: issued.questions.map((entry) => ({ ...entry, header: "Different" })),
          }
          expect(await f.heard(reconstructed)).toContain("The build runs unattended")
        }
        // Any other question of the agent's own still is (one step is enough: the guard is one).
        if (stage === "implement")
          expect(
            await f.heard({ questions: [{ question: "May I also refactor this?" }] }),
          ).toContain("The build runs unattended")
        // Asked again, the reply is another one, with the same call and still no instruction to
        // stop for it.
        const again = await f.ask(question(id))
        expect(again.then_do).not.toBe(first.then_do)
        expect(again.then_do).toContain("already")
        expect(again.then_do.indexOf("Go on with everything")).toBeLessThan(
          again.then_do.indexOf("pass chat_questions.calls unchanged"),
        )
        expect(again.chat_questions.calls).toEqual(first.chat_questions.calls)
        if (stage === "implement") {
          for (const reply of [first, again]) {
            expect(reply.then_do).toContain(
              `qualitylayer question poll --task ${f.task.slug} --json`,
            )
            expect(reply.then_do).toContain("answered_meanwhile")
            expect(reply.then_do).toContain("all unread answers for the task once")
            expect(reply.then_do).toContain("Use the saved answer without asking for it again")
          }
        } else {
          expect(first.then_do).not.toContain("answered_meanwhile")
          expect(again.then_do).not.toContain("answered_meanwhile")
        }
        expect((await questionCmd(f.cli, ["cancel", "--id", id])).ok).toBe(true)
        // Once the question is gone, so is its way through the guard.
        if (stage === "implement")
          expect(await f.heard(first.chat_questions.calls[0])).toContain(
            "The build runs unattended",
          )
      }
    })

  test("a closed question points to task-wide pickup and preserves the App answer", async () => {
    const picker = PICKERS[0]
    if (!picker) throw new Error("The Claude Code question fixture is missing")
    const f = await fixture(picker, "standalone-app-answer")
    await f.stage("implement")
    const id = "app-answered"
    await f.ask(question(id))
    expect(
      await answerQuestion(f.ctx, f.task, "Leave it for Review", { via: "app" }),
    ).toMatchObject({ ok: true, data: { closed: true } })

    const refused = await questionCmd(f.cli, ["answered", "--id", id, "Push it"])
    expect(refused).toMatchObject({ ok: false, error: { code: "bad_args" } })
    if (refused.ok) throw new Error("The closed question accepted an answer")
    expect(refused.error.message).toStartWith("that question id is not open; nothing changed")
    expect(refused.error.message).toContain("If the person answered in the App")
    expect(refused.error.message).toContain(
      `qualitylayer question poll --task ${f.task.slug} --json`,
    )
    expect(refused.error.message).toContain("answered_meanwhile")
    expect(refused.error.message).toContain("all unread answers for the task once")
    expect(refused.error.message).toContain("Use the saved answer without asking for it again")
    expect(await questionCmd(f.cli, ["answered", "--id", "unknown", "Push it"])).toMatchObject({
      ok: false,
      error: { code: "bad_args", message: refused.error.message },
    })

    const read = await questionCmd(f.cli, ["poll"])
    expect(read).toMatchObject({
      ok: true,
      data: { answered_meanwhile: [{ id, choice: "Leave it for Review" }] },
    })
    const repeated = await questionCmd(f.cli, ["poll"])
    if (!repeated.ok) throw new Error(repeated.error.message)
    expect(repeated.data).not.toHaveProperty("answered_meanwhile")
  })

  for (const picker of PICKERS)
    test(`${picker.agent}: Verify's exit question is asked once, never holds the build, and its picker call passes the guard`, async () => {
      const f = await fixture(picker, `exit-${picker.agent}-session`)
      await f.stage("verify")
      await exitRecord(f.task, "verify-exit-3")
      const exit = JSON.stringify({ id: "verify-exit-3", recommended: 1 })
      const asked = await f.ask(exit)
      expect(asked.status).toBe("asked_in_chat")
      expect(asked.then_do).toBe(BUILD_ASKED_IN_CHAT)
      expect(JSON.stringify(asked.chat_questions.calls[0])).toContain("How should Verify go on?")
      expect(await f.heard(asked.chat_questions.calls[0])).not.toContain("deny")
      // Asked again it is the question that is open already, not a second one to stop for.
      const again = await f.ask(exit)
      expect(again.then_do).toBe(BUILD_ALREADY_IN_CHAT)
      expect(again.chat_questions.calls).toEqual(asked.chat_questions.calls)
    })

  for (const picker of PICKERS)
    test(`${picker.agent}: a need's question is asked once and never holds the build`, async () => {
      const f = await fixture(picker, `need-${picker.agent}-session`)
      await needRecord(f.task, "T1")
      for (const stage of ["implement", "verify"]) {
        await f.stage(stage)
        // The need's own question, as `terminalNeed` words it: the guard knows it by these words.
        const need = JSON.stringify({
          id: `need-T1-${stage}`,
          question: "Have you set this: The staging API key?",
          why: "The upload test calls staging.",
          choices: ["Done, it's set", "Not yet"],
          recommended: 1,
        })
        const asked = await f.ask(need)
        expect(asked.status).toBe("asked_in_chat")
        expect(asked.then_do).toBe(BUILD_ASKED_IN_CHAT)
        expect(await f.heard(asked.chat_questions.calls[0])).not.toContain("deny")
        const again = await f.ask(need)
        expect(again.then_do).toBe(BUILD_ALREADY_IN_CHAT)
        expect((await questionCmd(f.cli, ["cancel", "--id", `need-T1-${stage}`])).ok).toBe(true)
      }
    })

  test("a batch asked in the build goes on too, and its picker calls pass the guard", async () => {
    const picker = PICKERS[0] as Picker
    const f = await fixture(picker, "chat-batch-session")
    await f.stage("implement")
    const batch = JSON.stringify({
      id: "build-batch",
      title: "Release",
      questions: ["a", "b"].map((id) => ({
        id,
        question: `Release step ${id}?`,
        choices: ["Yes", "No"],
        recommended: 0,
        points: [],
      })),
    })
    const first = await f.ask("--batch", batch)
    expect(first.then_do).toStartWith("Go on with everything that does not depend on the answer.")
    for (const call of first.chat_questions.calls) expect(await f.heard(call)).not.toContain("deny")
    const again = await f.ask("--batch", batch)
    expect(again.then_do).not.toBe(first.then_do)
    expect(again.then_do).toContain("already")
  })

  test("before the build the chat reply is the one that waits for the person", async () => {
    const f = await fixture(PICKERS[0] as Picker, "chat-plan-session")
    for (const stage of ["plan"]) {
      await f.stage(stage)
      const asked = await f.ask(question(`scope-${stage}`))
      expect(asked.then_do).toContain("end your turn and record the person's next answer")
      expect((await questionCmd(f.cli, ["cancel", "--id", `scope-${stage}`])).ok).toBe(true)
    }
  })

  test("copilot started in a terminal names no session: the question it was handed still passes", async () => {
    const picker = PICKERS.find((p) => p.agent === "copilot") as Picker
    const f = await fixture(picker, "copilot-terminal-session", false)
    await f.stage("implement")
    const first = await f.ask(question("push-unnamed"))
    expect(await f.heard(first.chat_questions.calls[0])).not.toContain("deny")
    expect(await f.heard({ message: "Something else?" })).toContain("The build runs unattended")
  })
})
