// The review and the asks are logs of events that ride on the team backend's comments: one
// comment per event, its structure in `quote`. What the owner says is kept on this machine in
// a file of the task's runtime folder (review.json, asks.json), sent to the team once, and
// marked `o:1` on the wire so that a pull does not bring it back.

import { join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { Task } from "../task/store.ts"

type Where = Pick<Task, "runtimeDir">

/** The owner's words in a log: the file's name. */
export type OwnLog = "review" | "asks"

/** An event as kept on this machine; `sent` once the team backend has it. */
type Kept<E> = E & { sent?: true; ownerSent?: true }

const pathOf = (task: Where, log: OwnLog) => join(task.runtimeDir, `${log}.json`)
const lockOf = (task: Where, log: OwnLog) => join(task.runtimeDir, `${log}.lock`)

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

/** Whether a team comment of `doc` is a word this machine wrote and mirrored: it is not heard back. */
export function isMirrored(
  c: { doc: string; quote: string; source?: string; owner?: true },
  doc: string,
  options: { requireOwner?: boolean } = {},
): boolean {
  if (c.doc !== doc || c.source === "link") return false
  if (options.requireOwner && c.owner !== true) return false
  try {
    const head = JSON.parse(c.quote) as unknown
    return isRecord(head) && head.o === 1
  } catch {
    return false
  }
}

export async function readOwn<E>(ctx: Ctx, task: Where, log: OwnLog): Promise<Kept<E>[]> {
  if (!(await ctx.fs.exists(pathOf(task, log)))) return []
  try {
    const parsed = JSON.parse(await ctx.fs.readFile(pathOf(task, log))) as unknown
    return Array.isArray(parsed) ? (parsed as Kept<E>[]) : []
  } catch {
    return []
  }
}

/**
 * Add events to the log. `make` sees what is kept so far, under the log's lock, and answers with
 * the events to add or the reason it adds none.
 */
export async function appendOwnWith<E extends { id: string }>(
  ctx: Ctx,
  task: Where,
  log: OwnLog,
  make: (kept: Kept<E>[]) => Promise<Result<E[]>> | Result<E[]>,
): Promise<Result<E[]>> {
  return ctx.fs.withLock(lockOf(task, log), async () => {
    const own = await readOwn<E>(ctx, task, log)
    const made = await make(own)
    if (!made.ok) return made
    await ctx.fs.mkdir(task.runtimeDir)
    await ctx.fs.atomicWrite(
      pathOf(task, log),
      `${JSON.stringify([...own, ...made.data], null, 2)}\n`,
    )
    return ok(made.data)
  })
}
