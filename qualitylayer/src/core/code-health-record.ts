// The last code-health result of a task's Verify, kept beside its scans: a run that could not check
// is said where the person decides, not only in the command's reply.

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import type { Task } from "./task/store.ts"
import type { CodeHealthLane, IntroducedFinding } from "./verify-code-health.ts"

export type CodeHealthRecord = Pick<CodeHealthLane, "state" | "reason"> & {
  at: number
  /** What the change added or worsened. */
  introduced?: IntroducedFinding[]
}

const recordPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "code-health.json")

export async function keepCodeHealth(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  { state, reason, introduced }: CodeHealthLane,
): Promise<void> {
  try {
    const record: CodeHealthRecord = {
      at: ctx.clock.now(),
      state,
      introduced,
      ...(reason ? { reason } : {}),
    }
    await ctx.fs.mkdir(task.runtimeDir)
    await ctx.fs.atomicWrite(recordPath(task), `${JSON.stringify(record)}\n`)
  } catch {
    // The reply still says what ran; only the line on the page goes without it.
  }
}

export async function readCodeHealth(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<CodeHealthRecord | null> {
  try {
    const value = JSON.parse(await ctx.fs.readFile(recordPath(task))) as CodeHealthRecord
    return typeof value?.state === "string" ? value : null
  } catch {
    return null
  }
}
