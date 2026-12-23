// "Show the Plan's diff": what the agent changed since the person last reviewed the Plan. When
// the person sends changes, the Plan as they saw it is kept (plan-reviewed.md in the task's
// runtime folder); the next revision is read against it as a line diff. Nothing here is a gate:
// it only says what moved.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type LineOp, lineOps } from "../line-diff.ts"
import { type Task, taskDocPath } from "../task/store.ts"

const snapshotPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "plan-reviewed.md")

/** Keep the Plan as it stands: the person is about to send changes against it. */
export async function snapshotPlan(
  ctx: Ctx,
  task: Pick<Task, "dir" | "runtimeDir">,
): Promise<void> {
  await ctx.fs.mkdir(task.runtimeDir)
  const path = taskDocPath(task, "plan")
  if (await ctx.fs.exists(path))
    await ctx.fs.atomicWrite(snapshotPath(task), await ctx.fs.readFile(path))
}

/** The changed lines with `context` lines around each change, `…` between the groups. */
export function showDiff(ops: LineOp[], context = 2): string {
  const near = ops.map(() => false)
  ops.forEach((o, at) => {
    if (o.op === " ") return
    for (let k = Math.max(0, at - context); k <= Math.min(ops.length - 1, at + context); k++)
      near[k] = true
  })
  const out: string[] = []
  let gap = false
  ops.forEach((o, index) => {
    if (!near[index]) {
      gap = out.length > 0
      return
    }
    if (gap) out.push("…")
    gap = false
    out.push(`${o.op}${o.line}`)
  })
  return out.join("\n")
}

/**
 * What changed in the Plan since the person last sent changes on it, as diff lines (`+`, `-`,
 * and a space for context); null when nothing was sent yet or nothing changed.
 */
export async function planChanges(
  ctx: Ctx,
  task: Pick<Task, "dir" | "runtimeDir">,
): Promise<string | null> {
  const then = snapshotPath(task)
  const now = taskDocPath(task, "plan")
  if (!(await ctx.fs.exists(then)) || !(await ctx.fs.exists(now))) return null
  const before = (await ctx.fs.readFile(then)).split(/\r?\n/)
  const after = (await ctx.fs.readFile(now)).split(/\r?\n/)
  const ops = lineOps(before, after)
  if (!ops.some((o) => o.op !== " ")) return null
  return showDiff(ops)
}
