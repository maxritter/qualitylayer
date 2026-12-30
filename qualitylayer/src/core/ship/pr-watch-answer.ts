// What `pr watch` answers, and the answers it has before it looks at the host: no request to watch, one that
// is on hold, one it gave up on.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { readByGh, unreadWords } from "./pr-address.ts"
import { readHold } from "./pr-record-beside.ts"
import type { PrRemark } from "./pr-threads.ts"
import { type FailingCheck, gaveUpSay } from "./pr-watch-github.ts"
import { MAX_ATTEMPTS, readWatch, type WatchRecord, writeWatch } from "./pr-watch-record.ts"
import { ghInstalled, pullRequestOf, readHere, storedUrl } from "./pull-request.ts"

/** Every status the command answers with; the text Ship gives the agent names each one. */
export const WATCH_STATUSES = [
  "green",
  "pending",
  "failing",
  "conflict",
  "gave-up",
  "waits-for-person",
  "on-hold",
  "no-checks",
  "timed-out",
  "merged",
  "closed",
] as const

export type WatchStatus = (typeof WATCH_STATUSES)[number]

export type WatchAnswer = {
  status: WatchStatus
  url: string
  number: number | null
  /** Fix attempts used so far, of three. */
  attempt: number
  attempts_left: number
  failing?: FailingCheck[]
  conflict?: { base: string; files: string[] }
  /** On gave-up: the checks that still fail. */
  still_failing?: string[]
  /** On pending and timed-out: the checks that still run. */
  running?: string[]
  /** On green: review threads the author has not triaged yet. */
  open_threads?: number
  /** On green: the pull request of the task that has to merge before this one. */
  merges_after?: string
  /** On green: comments and review texts on the pull request not told before. */
  remarks?: PrRemark[]
  /** One line for the agent to say or act on. */
  say: string
}

export const bad = (message: string) => err({ code: "bad_args" as const, message })

export const fresh = (url: string, now: number): WatchRecord => ({
  url,
  state: "watching",
  attempt: 0,
  max: MAX_ATTEMPTS,
  failing: [],
  base: "",
  files: [],
  at: now,
  started: now,
  attempts: [],
  told: [],
})

export const left = (w: Pick<WatchRecord, "attempt">) => Math.max(0, MAX_ATTEMPTS - w.attempt)

/** What a watch that gave up says, from the record alone: a stop on a conflict names no failing check. */
export function gaveUp(w: WatchRecord, number: number | null): WatchAnswer {
  const conflict = w.failing.length === 0
  return {
    status: "gave-up",
    url: w.url,
    number,
    attempt: w.attempt,
    attempts_left: 0,
    still_failing: w.failing,
    ...(conflict ? { conflict: { base: w.base, files: w.files } } : {}),
    say: gaveUpSay(w),
  }
}

/** On hold there is nothing to do, whatever the checks say. */
export async function onHold(
  ctx: Ctx,
  task: Task,
  url: string,
): Promise<Result<WatchAnswer> | null> {
  const hold = await readHold(ctx, task, url)
  if (hold === null) return null
  const watch = await readWatch(ctx, task)
  const w = watch?.url === url ? watch : fresh(url, ctx.clock.now())
  // Whoever watched stops here: an agent still at work would keep the wake-ups off once it is lifted.
  if (watch === w) await writeWatch(ctx, task, { ...w, state: "person" })
  return ok({
    status: "on-hold",
    url,
    number: null,
    attempt: w.attempt,
    attempts_left: left(w),
    say: `The pull request is on hold: ${hold.reason}. Change, push and merge nothing until the hold is lifted.`,
  })
}

/** The pull request to watch: the one remembered for the task, else the one its branch has. */
export async function watchedUrl(ctx: Ctx, task: Task): Promise<Result<string>> {
  const kept = await storedUrl(ctx, task)
  if (kept !== null && !readByGh(kept))
    return readHere(ctx, kept) ? ok(kept) : bad(unreadWords(kept))
  if (!ghInstalled(ctx))
    return bad("gh is not installed here, so the pull request cannot be watched.")
  const url = kept ?? (await pullRequestOf(ctx, task, true))?.url ?? null
  return url === null ? bad("This task has no pull request to watch.") : ok(url)
}

/** What green says of a request that merges after another one. */
export const inOrder = (
  first: string | null,
  say: string,
): Pick<WatchAnswer, "say" | "merges_after"> =>
  first === null
    ? { say }
    : { say: `${say} It merges after ${first}: offer its merge only then.`, merges_after: first }
