// Whether the approved project checks stand on the code as it is.

import type { Ctx } from "../ctx.ts"
import { readCheckRecords } from "./check-receipts.ts"
import { commandsFor } from "./checks-commands.ts"
import { checkKeys } from "./checks-keys.ts"
import type { CheckRecord } from "./checks-runner.ts"
import type { Task } from "./task/store.ts"

async function passedNow(ctx: Ctx, task: Task, last: CheckRecord | undefined): Promise<boolean> {
  if (!last?.ran || last.exit !== 0 || last.timedOut || last.notRun || !last.key) return false
  const now = await checkKeys(ctx, task, last.command)
  if (now === null) return false
  return last.inputs === undefined ? now.key === last.key : now.inputs === last.inputs
}

/** Every approved project check ran and passed on the current inputs. */
export async function allChecksPassed(ctx: Ctx, task: Task): Promise<boolean> {
  const found = await commandsFor(ctx, task)
  if (!found.ok || found.data.now.length === 0) return false
  const { now, approved } = found.data
  if (!now.every((command) => approved?.includes(command))) return false
  const runs = (await readCheckRecords(ctx, task)).filter(({ scope }) => scope === "all")
  for (const command of now)
    if (
      !(await passedNow(
        ctx,
        task,
        runs.findLast((run) => run.command === command),
      ))
    )
      return false
  return true
}
