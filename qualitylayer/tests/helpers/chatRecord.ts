// A Claude Code chat whose record a test writes as it goes: what the person types, what the agent says,
// and the commands it runs with what they print.

import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { Ctx } from "../../src/ctx.ts"
import { agentChat, SESSION } from "./agentChat.ts"
import { claudeTranscript } from "./pickerTranscript.ts"

export type Chat = {
  ctx: Ctx
  types(words: string): Promise<void>
  /** Words of their own, typed into the agent's question dialog. */
  answers(question: string, words: string): Promise<void>
  says(words: string): Promise<void>
  /** A command line the agent ran, and what it printed; `failed` when its last command did. */
  runs(command: string, output: string, failed?: boolean): Promise<void>
}

export async function chatRecord(
  root: string,
  cwd: string,
  session = SESSION,
  env: Record<string, string> = {},
): Promise<Chat> {
  const rows: object[] = []
  const file = claudeTranscript(join(root, "home"), cwd, session)
  /** One more row, a moment after what came before it. */
  async function record(type: string, content: unknown, more: object = {}): Promise<void> {
    await Bun.sleep(3)
    const message = { role: type, content }
    const at = { sessionId: session, timestamp: new Date().toISOString() }
    rows.push({ type, entrypoint: "cli", ...at, message, ...more })
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`)
    await Bun.sleep(3)
  }
  return {
    ctx: await agentChat(root, cwd, [], { CLAUDE_CODE_SESSION_ID: session, ...env }),
    types: (words) => record("user", words),
    answers: async (question, words) => {
      const id = `toolu_${rows.length}`
      const input = { questions: [{ id: "q", question, options: [{ label: "No" }] }] }
      await record("assistant", [{ type: "tool_use", id, name: "AskUserQuestion", input }])
      await record("user", [{ type: "tool_result", tool_use_id: id, content: "" }], {
        toolUseResult: { ...input, answers: { [question]: words }, annotations: {} },
        permissionDecision: { decision: "accept", source: "user_temporary" },
      })
    },
    says: (text) => record("assistant", [{ type: "text", text }]),
    runs: async (command, output, failed = false) => {
      const id = `toolu_${rows.length}`
      await record("assistant", [{ type: "tool_use", id, name: "Bash", input: { command } }])
      const result = { type: "tool_result", tool_use_id: id, content: output, is_error: failed }
      await record("user", [result])
    },
  }
}
