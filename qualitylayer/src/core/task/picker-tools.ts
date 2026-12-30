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

/** Codex's second question tool returns at once, and Codex closes a dialog when the turn ends. */
const CODEX_WAITS =
  "the one that waits, not `request_user_input_async`. Stay in your turn until it is answered: the dialog closes with your turn. Closed unanswered, tell them that they can answer here in their own words"

/** How a reply names the tool an agent asks with. */
export const askWith = (tool: string): string =>
  tool === PICKER_TOOLS.codex ? `${tool} (${CODEX_WAITS})` : tool

const NAMES = new Set(Object.values(PICKER_TOOLS))

/** Whether this tool asks the person a question, whichever agent has it. */
export const isPickerTool = (name: string): boolean => NAMES.has(name)
