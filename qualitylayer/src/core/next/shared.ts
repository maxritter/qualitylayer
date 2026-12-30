import { relative } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type Task, taskDocPath } from "../task/store.ts"

export type NextPayload = Record<string, unknown>

/** The stages a build lives in: one checkout holds it. */
export const BUILD_STAGES = ["implement", "verify"]

export function base(task: Task, extra: Record<string, unknown>): NextPayload {
  return {
    task: task.slug,
    type: task.type,
    answers: task.answers,
    ...extra,
  }
}

/** Said where a build starts: the person follows it by its slices. */
export const slicesFirst = (task: Task): string =>
  `Unless it is a small fix, first write its slices to \`${relative(task.repoRoot, taskDocPath(task, "implement"))}\`.`

/** Truthful timeout signal when a bounded run or wrapper sets `QUALITYLAYER_TIMEOUT_SECONDS`. */
export function timeoutSignal(ctx: Ctx): NextPayload {
  const raw = ctx.env.get("QUALITYLAYER_TIMEOUT_SECONDS")
  if (!raw) return {}
  const seconds = Number(raw)
  return Number.isFinite(seconds) && seconds > 0 ? { timeout_seconds: Math.round(seconds) } : {}
}
