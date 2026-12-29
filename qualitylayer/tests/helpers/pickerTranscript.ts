// What the agent clients write to their own transcript when the person answers a picker, in the
// layouts the real clients use: Claude Code's `~/.claude/projects/<cwd as a folder>/<session>.jsonl`
// (an assistant `tool_use`, then a user `tool_result` with the tool's own result) and Codex's
// `~/.codex/sessions/YYYY/MM/DD/rollout-<time>-<thread id>.jsonl` (a `function_call` and its
// `function_call_output`). `hook activity` records a pick only when its transcript holds it.

import { join } from "node:path"

/** Claude Code names the project folder after the directory, every other character a dash. */
export const claudeFolder = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, "-")

export const claudeTranscript = (home: string, cwd: string, session: string): string =>
  join(home, ".claude", "projects", claudeFolder(cwd), `${session}.jsonl`)

export const codexTranscript = (home: string, session: string): string =>
  join(
    home,
    ".codex",
    "sessions",
    "2026",
    "10",
    "05",
    `rollout-2026-10-05T09-00-00-${session}.jsonl`,
  )
