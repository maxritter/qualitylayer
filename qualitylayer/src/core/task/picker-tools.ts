import type { NativeAgent } from "../agents/ids.ts"

/** Each picker agent's question tool, as its session record names it. */
export const PICKER_TOOLS: Partial<Record<NativeAgent, string>> = {
  "claude-code": "AskUserQuestion",
  codex: "request_user_input",
  pi: "ql_ask",
  opencode: "question",
  antigravity: "ask_question",
  grok: "ask_user_question",
  copilot: "ask_user",
}

const NAMES = new Set(Object.values(PICKER_TOOLS))

/** Whether this tool asks the person a question, whichever agent has it. */
export const isPickerTool = (name: string): boolean => NAMES.has(name)
