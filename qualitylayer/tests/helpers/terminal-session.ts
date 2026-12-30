import { Database } from "bun:sqlite"
import { appendFile, mkdir } from "node:fs/promises"
import { delimiter, dirname, join } from "node:path"
import type { NativeAgent } from "../../src/core/agents/ids.ts"
import { piSessionDirectory } from "../../src/core/agents/storage.ts"
import { realCtx } from "../../src/ctx.ts"
import { fakeExecutable } from "./fakeExecutable.ts"
import { claudeTranscript, codexTranscript } from "./pickerTranscript.ts"
import { tmpRepo } from "./tmpRepo.ts"

/** Synthetic native stores exercise the public transport; they are not live-client evidence. */
export async function terminalSession(
  agent: Exclude<
    NativeAgent,
    "cursor" | "grok" | "antigravity" | "copilot" | "oh-my-pi"
  > = "claude-code",
) {
  const repo = await tmpRepo()
  const session = `journey-${agent}`
  repo.env.QUALITYLAYER_AGENT = agent
  repo.env[
    {
      "claude-code": "CLAUDE_CODE_SESSION_ID",
      codex: "CODEX_THREAD_ID",
      pi: "PI_SESSION_ID",
      opencode: "OPENCODE_SESSION_ID",
    }[agent]
  ] = session
  delete repo.env.QUALITYLAYER_NO_BROWSER
  const witnesses = join(repo.root, "desktop-attempts.jsonl")
  const stubs = join(repo.root, "desktop")
  await mkdir(stubs)
  for (const command of [
    "open",
    "osascript",
    "xdg-open",
    "notify-send",
    "wslview",
    "explorer.exe",
    "rundll32.exe",
  ]) {
    // The witness file reaches the stub through the environment, so a stub's source is the same in
    // every session and a Windows run compiles each once, not once per session (7 compiles of a
    // 100 MB runtime each, which alone used up the journeys' 120 s). fakeExecutable adds the .exe.
    fakeExecutable(
      stubs,
      process.platform === "win32" ? command.replace(/\.exe$/, "") : command,
      'require("node:fs").appendFileSync(process.env.QL_DESKTOP_WITNESSES, JSON.stringify(process.argv.slice(1))+"\\n")',
    )
  }
  repo.env.QL_DESKTOP_WITNESSES = witnesses
  repo.env.PATH = `${stubs}${delimiter}${repo.env.PATH}`
  repo.env.DISPLAY = ":99"
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  let seq = 0
  const transcript =
    agent === "claude-code"
      ? claudeTranscript(repo.home, repo.repo, session)
      : agent === "codex"
        ? codexTranscript(repo.home, session)
        : agent === "pi"
          ? join(piSessionDirectory(ctx, repo.repo) as string, `2026-10-19_${session}.jsonl`)
          : join(repo.home, ".local/share/opencode/opencode.db")
  await mkdir(dirname(transcript), { recursive: true })
  if (agent === "opencode") {
    const db = new Database(transcript)
    db.exec(
      "CREATE TABLE session_v2 (id TEXT PRIMARY KEY, directory TEXT); CREATE TABLE session_message (session_id TEXT, seq INTEGER, type TEXT, time_created INTEGER, data TEXT)",
    )
    db.query("INSERT INTO session_v2 VALUES (?, ?)").run(session, repo.repo)
    db.close()
  } else if (agent !== "claude-code") {
    await Bun.write(
      transcript,
      `${JSON.stringify(agent === "pi" ? { type: "session", id: session, cwd: repo.repo } : { type: "session_meta", payload: { id: session, cwd: repo.repo } })}\n`,
    )
  }
  const user = async (words: string) => {
    const at = Date.now() + 1
    if (agent === "opencode") {
      const db = new Database(transcript)
      db.query("INSERT INTO session_message VALUES (?, ?, 'user', ?, ?)").run(
        session,
        ++seq,
        at,
        JSON.stringify({ text: words }),
      )
      db.close()
    } else {
      const row =
        agent === "codex"
          ? {
              type: "event_msg",
              timestamp: new Date(at).toISOString(),
              payload: { type: "user_message", message: words },
            }
          : {
              type: agent === "pi" ? "message" : "user",
              sessionId: session,
              timestamp: new Date(at).toISOString(),
              message: { role: "user", content: words },
            }
      await appendFile(transcript, `${JSON.stringify(row)}\n`)
    }
    return repo.run(["hook", "prompt"], {
      input: JSON.stringify({ cwd: repo.repo, session_id: session, prompt: words }),
    })
  }
  const tool = {
    "claude-code": "AskUserQuestion",
    codex: "request_user_input",
    pi: "ql_ask",
    opencode: "question",
  }[agent]
  const picker = async (
    input: {
      questions: {
        id?: string
        question: string
        options?: { label: string; description?: string }[]
      }[]
    },
    label: string,
    id: string,
    save = true,
  ) => {
    const at = Date.now() + 1
    const question = input.questions[0]
    if (!question) throw new Error("fixture picker has no question")
    // Words that are no choice are what the person typed into the dialog's own field.
    const typed = !question.options?.some((option) => option.label.startsWith(label))
    const taken = question.options?.find((option) => option.label.startsWith(label))
    const answer =
      agent === "claude-code"
        ? { ...input, answers: { [question.question]: label }, annotations: {} }
        : agent === "codex" && typed
          ? { answers: { [question.id ?? ""]: ["None of the above", `user_note: ${label}`] } }
          : { answers: { [question.id ?? question.question]: [label] } }
    if (save) {
      // What the agent's hook reports as it opens its question tool.
      await repo.run(["hook", agent === "codex" ? "live" : "ask"], {
        input: JSON.stringify({
          hook_event_name: "PreToolUse",
          session_id: session,
          cwd: repo.repo,
          tool_name: tool,
          tool_use_id: id,
          tool_input: input,
        }),
      })
      let rows: unknown[]
      if (agent === "codex")
        // Its agent asks through a helper kept from an earlier script: only Codex's own answer says what.
        rows = [
          {
            type: "response_item",
            // The script began before the review stood: it opens the review itself, then asks.
            timestamp: new Date(at - 60_000).toISOString(),
            payload: {
              ...{ type: "custom_tool_call", name: "exec", call_id: `call-${id}` },
              input: 'await eval(load("ask"))("review")',
            },
          },
          {
            type: "event_msg",
            timestamp: new Date(at).toISOString(),
            payload: {
              type: "item_completed",
              item: { type: "CommandExecution", command: ["zsh", "-lc", "qualitylayer gate open"] },
            },
          },
          {
            type: "retained_context",
            timestamp: new Date(at + 1).toISOString(),
            payload: {
              ...{ type: "verified_answer", call_id: id },
              questions: [
                typed
                  ? {
                      question: question.question,
                      answer: `None of the above\nuser_note: ${label}`,
                    }
                  : {
                      question: `${question.question}\n${taken?.label}: ${taken?.description}`,
                      answer: taken?.label,
                    },
              ],
            },
          },
          {
            type: "response_item",
            timestamp: new Date(at + 1).toISOString(),
            payload: {
              ...{ type: "custom_tool_call_output", call_id: `call-${id}` },
              output: [{ type: "input_text", text: "Script completed\n" }],
            },
          },
        ]
      else if (agent === "pi")
        rows = [
          {
            type: "message",
            timestamp: new Date(at).toISOString(),
            message: {
              role: "assistant",
              content: [{ type: "toolCall", id, name: tool, arguments: input }],
            },
          },
          {
            type: "message",
            timestamp: new Date(at + 1).toISOString(),
            message: {
              role: "toolResult",
              toolCallId: id,
              toolName: tool,
              content: [{ type: "text", text: JSON.stringify(answer) }],
              isError: false,
            },
          },
        ]
      else
        rows = [
          {
            type: "assistant",
            sessionId: session,
            timestamp: new Date(at).toISOString(),
            message: { role: "assistant", content: [{ type: "tool_use", id, name: tool, input }] },
          },
          {
            type: "user",
            sessionId: session,
            timestamp: new Date(at + 1).toISOString(),
            message: {
              role: "user",
              content: [{ type: "tool_result", tool_use_id: id, content: "answered" }],
            },
            toolUseResult: answer,
            permissionDecision: {
              decision: "accept",
              source: "user_temporary",
              grantScope: "once",
            },
          },
        ]
      if (agent === "opencode") {
        // Contract fixture only: no live OpenCode question-result sample has been captured.
        const db = new Database(transcript)
        db.query("INSERT INTO session_message VALUES (?, ?, 'assistant', ?, ?)").run(
          session,
          ++seq,
          at,
          JSON.stringify({
            content: [
              {
                type: "tool",
                id,
                name: tool,
                executed: true,
                time: { created: at, completed: at + 1 },
                state: { status: "completed", input, content: JSON.stringify(answer) },
              },
            ],
          }),
        )
        db.close()
      } else await appendFile(transcript, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`)
    }
    const payload = JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: session,
      cwd: repo.repo,
      tool_name: tool,
      tool_use_id: id,
      tool_input: input,
      tool_response: answer,
    })
    const replay = () => repo.run(["hook", "activity"], { input: payload })
    await replay()
    if (save && agent === "codex") await repo.run(["hook", "live"], { input: payload })
    return replay
  }
  return { repo, session, agent, user, picker, witnesses, ctx }
}
