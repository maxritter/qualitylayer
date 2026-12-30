// What of a task's front matter counts only by QualityLayer's own record. The agent writes that file, so
// a review switched off there, or a claim to run in the background, where nobody approves, is none.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { applyOverrides } from "../scaling.ts"
import { appendEvent, patchReadme, type Task } from "./store.ts"

const recordPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "overrides.json")

/** The reviews switched on or off by command or in the App; the file may only ask for more. */
async function overridesOf(ctx: Ctx, task: Task): Promise<string[]> {
  const recorded = await ctx.fs
    .readFile(recordPath(task))
    .then((text) => JSON.parse(text) as string[])
    .catch(() => [])
  const more = task.overrides.filter((word) => word.startsWith("+"))
  const both = more.length > 0 ? applyOverrides(recorded, more) : null
  return both?.ok ? both.data : recorded
}

/** Whether each pinned run is a background one: a run is pinned once, so it is read once. */
const pinned = new Map<string, boolean>()
async function inBackground(ctx: Ctx, { runtimeDir }: Task): Promise<boolean> {
  const known = pinned.get(runtimeDir)
  if (known !== undefined) return known
  const run = await readTaskFactoryRun(ctx, runtimeDir).catch(() => null)
  if (run !== null) pinned.set(runtimeDir, run.pinnedSpec.background === true)
  return run?.pinnedSpec.background === true
}

/** The task as its file says, without what only the record can say. */
export async function asRecorded(ctx: Ctx, task: Task): Promise<Task> {
  const overrides = await overridesOf(ctx, task)
  const { factory } = task
  if (!factory?.background || (await inBackground(ctx, task))) return { ...task, overrides }
  const { background: _claimed, ...asked } = factory
  return { ...task, overrides, factory: asked }
}

/** Keep the switches in the file and in the record; `asked`: the person's message that switched one off. */
export async function saveOverrides(
  ctx: Ctx,
  task: Task,
  overrides: string[],
  asked?: string,
): Promise<void> {
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(recordPath(task), `${JSON.stringify(overrides)}\n`)
  await patchReadme(ctx, task, { overrides })
  await appendEvent(ctx, task, { event: "task_overridden", overrides, ...(asked ? { asked } : {}) })
}
