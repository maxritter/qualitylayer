// A pull request on hold waits for something outside: nothing about it asks the person, wakes the agent
// or merges until the hold is lifted. Only this module writes `pull-request-hold.json`.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { dropRequest } from "./pr-beside.ts"
import { type PrHold, readPullRequestRecord } from "./pr-record.ts"
import { holdPath } from "./pr-record-beside.ts"

const REASON_CHARS = 200

const refused = (message: string) => err({ code: "bad_args" as const, message })

const THEIRS = "The person put it on hold: only their words change that, with --asked."

/** The person's hold is theirs: an agent alone neither replaces nor lifts it, nor drops what it holds. */
const theirs = (hold: PrHold | undefined, by: PrHold["by"]): boolean =>
  hold?.by === "person" && by === "agent"

/** Stop following a request beside the task's own. */
export async function dropHeld(ctx: Ctx, request: Task, by: PrHold["by"]): Promise<Result<null>> {
  const { hold } = (await readPullRequestRecord(ctx, request)) ?? {}
  return theirs(hold, by) ? refused(THEIRS) : dropRequest(ctx, request)
}

export async function holdRequest(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  { reason, by }: { reason: unknown; by: PrHold["by"] },
): Promise<Result<PrHold>> {
  const why = typeof reason === "string" ? reason.replace(/\s+/g, " ").trim() : ""
  if (why === "") return refused("Say what the pull request waits for.")
  const record = await readPullRequestRecord(ctx, task)
  if (record?.state !== "open") return refused("This task has no open pull request.")
  if (theirs(record.hold, by)) return refused(THEIRS)
  const hold: PrHold = { reason: why.slice(0, REASON_CHARS), by, at: ctx.clock.now() }
  await ctx.fs.atomicWrite(
    holdPath(task),
    `${JSON.stringify({ url: record.url, ...hold }, null, 2)}\n`,
  )
  return ok(hold)
}

/** Lift the hold. One the person set is theirs to lift. */
export async function liftHold(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  by: PrHold["by"],
): Promise<Result<null>> {
  const { hold } = (await readPullRequestRecord(ctx, task)) ?? {}
  if (hold === undefined) return refused("This pull request is not on hold.")
  if (theirs(hold, by)) return refused(THEIRS)
  await ctx.fs.remove(holdPath(task))
  return ok(null)
}
