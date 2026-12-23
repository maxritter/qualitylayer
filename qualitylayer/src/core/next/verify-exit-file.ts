// The exit's record in the task's runtime folder, and its question while it waits for the person.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { VerifyExit } from "../engine-client/contract.ts"
import { openQuestion } from "../task/question.ts"
import { readBatch } from "../task/question-batch.ts"
import type { Task } from "../task/store.ts"

export const exitPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "verify-exit.json")

export async function readVerifyExit(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<VerifyExit | null> {
  try {
    const value = JSON.parse(await ctx.fs.readFile(exitPath(task))) as VerifyExit
    return value.schema === 1 && typeof value.id === "string" && Array.isArray(value.items)
      ? value
      : null
  } catch {
    return null
  }
}

export async function openExitQuestion(ctx: Ctx, task: Task, id: string) {
  const open = await openQuestion(ctx, task)
  return open?.id === id
    ? open
    : ((await readBatch(ctx, task))?.questions.find((q) => q.id === id) ?? null)
}
