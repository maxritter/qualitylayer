// What a stage's check suite is on right now: one small file in the task's runtime folder, written as
// each check starts and ends. It is for the App's list only. The results are the run's own records
// (stage-suite.ts), no gate or reply reads this file, and it says nothing once its process is gone.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import {
  type CheckOutcome,
  type ComponentCheckRecord,
  isSwitchedOff,
} from "../../factory-contracts.ts"
import { pidAlive } from "../self.ts"
import type { Task } from "../task/store.ts"

export type SuiteStepProgress = {
  started: number
  ended?: number
  outcome?: CheckOutcome
  /** It is switched off, so it did not run. */
  off?: true
}

export type SuiteProgress = {
  attemptId: string
  pid: number
  steps: Record<string, SuiteStepProgress>
}

/** Told as a check of the suite starts, and again with its result. */
export type SuiteWatch = (
  stepId: string,
  result?: Pick<ComponentCheckRecord, "outcome" | "summary">,
) => Promise<void>

type At = Pick<Task, "runtimeDir">

const progressPath = (task: At) => join(task.runtimeDir, "suite-progress.json")

/** Writes the file for one run of a suite. A failed write costs the App a mark, never the suite. */
export function suiteWatch(ctx: Ctx, task: At, attemptId: string): SuiteWatch {
  const progress: SuiteProgress = { attemptId, pid: process.pid, steps: {} }
  let last = Promise.resolve()
  return (stepId, result) => {
    const at = ctx.clock.now()
    progress.steps[stepId] =
      result === undefined
        ? { started: at }
        : {
            started: progress.steps[stepId]?.started ?? at,
            ended: at,
            outcome: result.outcome,
            ...(isSwitchedOff(result) ? { off: true } : {}),
          }
    const text = `${JSON.stringify(progress)}\n`
    // One after the other: parallel checks would otherwise write an older state over a newer one.
    last = last.then(() => ctx.fs.atomicWrite(progressPath(task), text)).catch(() => {})
    return last
  }
}

export async function clearSuiteProgress(ctx: Ctx, task: At): Promise<void> {
  await ctx.fs.remove(progressPath(task)).catch(() => {})
}

/** The suite at work on this round; null for another round's file or one whose process ended. */
export async function readSuiteProgress(
  ctx: Ctx,
  task: At,
  attemptId: string | null,
  alive: (pid: number) => boolean = pidAlive,
): Promise<SuiteProgress | null> {
  try {
    const found = JSON.parse(await ctx.fs.readFile(progressPath(task))) as SuiteProgress
    return found.attemptId === attemptId && alive(found.pid) ? found : null
  } catch {
    return null
  }
}
