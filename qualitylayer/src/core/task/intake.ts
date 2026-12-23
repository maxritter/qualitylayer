// Startup command parsing: what a request's words ask for.

import type { TaskType } from "./store.ts"

/**
 * `start feature: <problem>` or `start bug: <problem>` (also `bugfix:`).
 */
export function parseStart(words: string): { type: TaskType; problem: string } | null {
  const match = words.trim().match(/^start\s+(feature|bug|bugfix|chat)\s*:\s*([\s\S]+)$/i)
  if (match === null) return null
  return {
    type:
      (match[1] ?? "").toLowerCase() === "chat"
        ? "chat"
        : (match[1] ?? "").toLowerCase() === "feature"
          ? "feature"
          : "bugfix",
    problem: (match[2] ?? "").trim(),
  }
}
