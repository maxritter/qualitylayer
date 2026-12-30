// The person hands a held review thread to the agent (`pr-access.ts` holds a thread with a comment by
// someone who cannot write to the repository, and a comment outside the threads by one). From then on
// it is an ordinary one: a thread waits in Your turn, both wake the agent and reach it. The hand-over covers the outside comments the thread
// holds now, as they read now; a later or an edited one holds it again. Only the person decides this, in the App or with `pr hand`.

import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { recordSeen } from "./pr-life.ts"
import { readPullRequestRecord } from "./pr-record.ts"
import { handedPath, readHanded } from "./pr-record-beside.ts"

const bad = (message: string) => err({ code: "bad_args" as const, message })

/** Record the hand-over of one held thread or remark of the task's open pull request; one that is not held changes nothing. */
export async function handThread(
  ctx: Ctx,
  task: Task,
  thread: string,
): Promise<Result<{ thread: string; by: string }>> {
  const record = await readPullRequestRecord(ctx, task)
  if (record === null || record.state !== "open") return bad("This task has no open pull request.")
  const row = record.threads.find((t) => t.id === thread)
  const remark = record.remarks?.find((r) => r.id === thread)
  const held = row ?? remark
  if (held === undefined)
    return bad(`The pull request has no unresolved thread or comment "${thread}" held for you.`)
  const by = row?.heldBy ?? held.by
  if (held.outside !== true) return ok({ thread, by })
  const comments = held.heldComments ?? []
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.withLock(join(task.runtimeDir, "pull-request-handed.lock"), async () => {
    const handed = await readHanded(ctx, task, record.url)
    handed.set(thread, { at: ctx.clock.now(), comments })
    await ctx.fs.atomicWrite(
      handedPath(task),
      `${JSON.stringify({ url: record.url, threads: Object.fromEntries(handed) }, null, 2)}\n`,
    )
  })
  // It waits on the person from now: Your turn says since when.
  await recordSeen(ctx, task)
  return ok({ thread, by })
}
