// The exit's record in the task's runtime folder, and its question while it waits for the person.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { VerifyExit } from "../engine-client/contract.ts"
import { cancelQuestion, openQuestion } from "../task/question.ts"
import { readBatch } from "../task/question-batch.ts"
import type { Task } from "../task/store.ts"

export const exitPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "verify-exit.json")

type Stored = Omit<VerifyExit, "schema"> & { schema: number }

async function stored(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<Stored | null> {
  try {
    const value = JSON.parse(await ctx.fs.readFile(exitPath(task))) as Stored
    return typeof value.id === "string" ? value : null
  } catch {
    return null
  }
}

export async function readVerifyExit(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<VerifyExit | null> {
  const exit = await stored(ctx, task)
  // Until version 17: an exit of 16.0.1 or earlier, which also stopped for a red check, no longer waits.
  return exit?.schema === 2 ? (exit as VerifyExit) : null
}

/** Removes the exit on record, with the question that was asked for it. */
export async function endExit(ctx: Ctx, task: Task): Promise<void> {
  const exit = await stored(ctx, task)
  if (exit === null) return
  await ctx.fs.remove(exitPath(task))
  await cancelQuestion(ctx, task, exit.id, { lifted: true })
}

export async function openExitQuestion(ctx: Ctx, task: Task, id: string) {
  const open = await openQuestion(ctx, task)
  return open?.id === id
    ? open
    : ((await readBatch(ctx, task))?.questions.find((q) => q.id === id) ?? null)
}
