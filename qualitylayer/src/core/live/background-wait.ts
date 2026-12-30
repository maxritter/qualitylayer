// Whether an agent that ended its turn has background work of its own open, which starts its next turn
// when it ends. A server left running looks the same as a test run, so for a shell only the agent
// knows whether it waits.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { sessionBackground } from "./read-background.ts"

/** `work`: it reports back by itself. `unsure`: something is open. `none`: nothing is. */
export type BackgroundWait = "work" | "unsure" | "none"

const ENDED = new Set(["completed", "failed", "killed", "stopped"])
/** Tasks that always report back. */
const REPORTS = new Set(["subagent", "workflow", "monitor"])
/** QualityLayer's own checks always end, and their end wakes the agent. */
const CHECKS = /^\s*qualitylayer\s+(?:check|done|verify)\b/
/** A command that waits for the person, however long they take: it is no work in progress. */
const PERSON_WAIT = /\bqualitylayer\b.*\b(?:question poll|gate wait)\b/

export async function backgroundWait(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  session: string,
  payload: Record<string, unknown>,
): Promise<BackgroundWait> {
  // Only Claude Code's hook lists its open work; the others' own records say no more than that some is.
  if (!Array.isArray(payload.background_tasks))
    return (await sessionBackground(ctx, task, session)) ? "unsure" : "none"
  const open = (payload.background_tasks as Record<string, unknown>[]).filter(
    (one) => !ENDED.has(String(one?.status)) && !PERSON_WAIT.test(String(one?.command)),
  )
  if (open.some((one) => REPORTS.has(String(one?.type)) || CHECKS.test(String(one?.command))))
    return "work"
  return open.length > 0 ? "unsure" : "none"
}
