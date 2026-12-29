// Asked-marker tracking and per-task verified summaries.

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { readCheckRecords } from "./check-receipts.ts"
import { commandsFor } from "./checks-commands.ts"
import type { CheckRecord } from "./checks-runner.ts"
import { ownEdits } from "./git/session-edits.ts"
import type { Task } from "./task/store.ts"

const checksAskedPath = (task: Task) => join(task.runtimeDir, "checks-asked.json")

/** `next` asked for `check all`: how many check records existed then, so a later `next` can tell the agent did it. */
export async function noteChecksAsked(ctx: Ctx, task: Task): Promise<void> {
  const records = (await readCheckRecords(ctx, task)).length
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(checksAskedPath(task), `${JSON.stringify({ records })}\n`)
}

function recordRanSinceAsked(
  last: CheckRecord | undefined,
  command: string,
  approved: string[] | null,
): boolean {
  if (approved?.includes(command) !== true || last === undefined) return false
  if (!last.ran || last.notRun) return false
  return last.exit !== null || (last.timedOut === true && last.timeoutMs !== undefined)
}

/**
 * The agent ran every approved project check after `next` last asked for them, and no session of the
 * task edited code since: what moved is another task's.
 */
export async function checksRanSinceAsked(ctx: Ctx, task: Task): Promise<boolean> {
  const asked = await ctx.fs
    .readFile(checksAskedPath(task))
    .then((text) => (JSON.parse(text) as { records?: unknown }).records)
    .catch(() => null)
  if (typeof asked !== "number") return false
  const found = await commandsFor(ctx, task, { kind: "all" })
  if (!found.ok || found.data.now.length === 0) return false
  const since = (await readCheckRecords(ctx, task)).slice(asked).filter((r) => r.scope === "all")
  const lasts = found.data.now.map((command) => since.filter((r) => r.command === command).at(-1))
  if (
    !lasts.every((last, i) =>
      recordRanSinceAsked(last, found.data.now[i] as string, found.data.approved),
    )
  )
    return false
  const began = Math.min(...lasts.map((last) => (last ? last.at - (last.ms ?? 0) : 0)))
  const edited = await ownEdits(ctx, { id: task.repoId, root: task.repoRoot }, task.slug, began)
  return edited.every((path) => path.startsWith("docs/plans/"))
}

/** Whether a task's verify command has passed, by task id: the App shows it as verified. */
export async function verifiedTasks(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<Set<string>> {
  const latest = new Map<string, boolean>()
  for (const record of await readCheckRecords(ctx, task))
    if (/^T\d+$/i.test(record.scope)) latest.set(record.scope.toUpperCase(), record.exit === 0)
  return new Set([...latest].filter(([, passed]) => passed).map(([id]) => id))
}
