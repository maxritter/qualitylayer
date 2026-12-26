// Startup command parsing: what a request's words ask for.

import type { TaskType } from "./store.ts"

/**
 * `start feature: <problem>` or `start bug: <problem>` (also `bugfix:`).
 */
export function parseStart(
  words: string,
): { type: Exclude<TaskType, "review">; problem: string } | null {
  const said = words.trim()
  const opening = said.match(/^start\s+(feature|bug|bugfix|chat)\s*:/i)
  if (opening === null) return null
  const problem = said.slice(opening[0].length).trim()
  if (problem === "") return null
  const type = (opening[1] ?? "").toLowerCase()
  return { type: type === "chat" || type === "feature" ? type : "bugfix", problem }
}
