// `pr watch`: the agent stays with the task's pull request until its checks pass. Thin parsing over
// core/ship/pr-watch.ts, which waits, reads the checks and counts the fix attempts.
// `pr read`: what people wrote on the task's pull request outside its review threads, for the agent.
// `pr read --stale`: the Claude Code mod's background read of every open pull request whose record
// is older than the server's poll, so the board stays current while the App is closed.
// What is decided about the task's pull requests (`pr hand`, `pr hold` and the rest) is pr-decide.ts's.

import { join } from "node:path"
import { readConfig } from "../../core/config.ts"
import { WorkflowStateBusy } from "../../core/lock-busy.ts"
import { ownValue } from "../../core/own-value.ts"
import { quotedBlock } from "../../core/quoted.ts"
import { unreadWords } from "../../core/ship/pr-address.ts"
import { isBeside } from "../../core/ship/pr-beside.ts"
import { followPullRequest } from "../../core/ship/pr-life.ts"
import { readPullRequestRecord } from "../../core/ship/pr-record.ts"
import { type PrThread, readableConversation } from "../../core/ship/pr-threads.ts"
import { type WatchOptions, watchPullRequest } from "../../core/ship/pr-watch.ts"
import type { WatchAnswer } from "../../core/ship/pr-watch-answer.ts"
import { quotedRemarks } from "../../core/ship/pr-watch-github.ts"
import { pullRequestOf, readHere, readsAny } from "../../core/ship/pull-request.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { withFileLock } from "../../file-lock.ts"
import { shippedWithOpenPullRequest } from "../../server/api.ts"
import { PULL_REQUEST_POLL_MS } from "../../server/pull-request-poll.ts"
import { DECISION_USAGE, DECISIONS, namedRequest } from "./pr-decide.ts"
import { parseArgs } from "./shared.ts"

const USAGE =
  "usage: qualitylayer pr watch [--wait <seconds>] [--limit <seconds>] [--again]   (--wait: the time before the first read, 300 by default; --limit: how long one call waits for running checks, 540 by default)\n" +
  "         (watch and read take --pr <request>: another pull request of the task, by its address, repository or number)\n" +
  "       qualitylayer pr read   (the comments outside the review threads, quoted; the ones held for the person are only counted)\n" +
  "       qualitylayer pr read --stale   (read again every open pull request whose record is older than two minutes)\n" +
  DECISION_USAGE

/** A whole number of seconds from a flag, in milliseconds; null when the flag is absent, an error when it is not a number. */
function seconds(flags: Record<string, string | true>, name: string): Result<number | null> {
  const given = flags[name]
  if (given === undefined) return ok(null)
  const value = given === true ? Number.NaN : Number(given)
  if (!Number.isFinite(value) || value < 0)
    return err({ code: "bad_args", message: `--${name} takes a number of seconds. ${USAGE}` })
  return ok(Math.round(value * 1000))
}

/** `pr watch` on a task: the flags read, the watch run, its answer as the command's data. */
export async function watchOn(
  ctx: Ctx,
  task: Task,
  flags: Record<string, string | true>,
): Promise<Result<WatchAnswer>> {
  const wait = seconds(flags, "wait")
  if (!wait.ok) return wait
  const limit = seconds(flags, "limit")
  if (!limit.ok) return limit
  const options: WatchOptions = {
    ...(wait.data !== null ? { initialWaitMs: wait.data } : {}),
    ...(limit.data !== null ? { callLimitMs: limit.data } : {}),
    ...(flags.again === true ? { again: true } : {}),
  }
  return watchPullRequest(ctx, task, options)
}

/** What one `pr read --stale` did: pull requests read now, still fresh, and left to a reader in another process. */
export type StaleRead = { read: number; fresh: number; busy: number; followed: boolean }

/**
 * Read again each open pull request whose record is older than the poll's interval. Several
 * sessions may ask at once: a task's lock is taken without waiting, and the record's age is looked
 * at again inside it, so one of them reads and the others use that copy. Nothing is read while
 * Settings › Watch pull requests is off or nothing here can read any.
 */
export async function readStale(ctx: Ctx): Promise<StaleRead> {
  const none: StaleRead = { read: 0, fresh: 0, busy: 0, followed: false }
  if (!(await readConfig(ctx)).pullRequests.watch || !readsAny(ctx)) return none
  const done: StaleRead = { ...none, followed: true }
  const old = async (task: Task) =>
    ctx.clock.now() - ((await readPullRequestRecord(ctx, task))?.readAt ?? 0) >=
    PULL_REQUEST_POLL_MS
  for (const { task } of await shippedWithOpenPullRequest(ctx)) {
    if (!(await old(task))) {
      done.fresh++
      continue
    }
    try {
      await withFileLock(
        join(task.runtimeDir, "pull-request-read.lock"),
        async () => {
          if (!(await old(task))) return done.fresh++
          await followPullRequest(ctx, task)
          return done.read++
        },
        { waitMs: 0, label: "a pull request read" },
      )
    } catch (cause) {
      if (!(cause instanceof WorkflowStateBusy)) throw cause
      done.busy++
    }
  }
  return done
}

const quotedThread = ({ id, path, line, comments }: PrThread) => ({
  ...{ id, path, line },
  said: quotedBlock(comments.map(({ by, text }) => `${by}: ${text}`).join("\n\n")),
})

/** `pr read`: the comments outside the review threads that the agent may read, newest last. */
async function readCmd(ctx: Ctx, task: Task): Promise<Result<unknown>> {
  const url = (await pullRequestOf(ctx, task))?.url
  if (url === undefined) return bad("This task has no pull request.")
  if (!readHere(ctx, url)) return bad(unreadWords(url))
  const read = await readableConversation(ctx, task, url)
  if (read === null) return bad("The pull request could not be read.")
  const record = await readPullRequestRecord(ctx, task)
  const beside = isBeside(task)
  const held = [...(record?.remarks ?? []), ...(beside ? (record?.threads ?? []) : [])]
  return ok({
    url,
    remarks: quotedRemarks(read.remarks),
    // The task's own threads come through its triage; those of another repository only here.
    ...(beside ? { threads: read.threads.map(quotedThread) } : {}),
    held_for_the_person: held.filter(({ outside }) => outside === true).length,
  })
}

const bad = (message: string) => err({ code: "bad_args" as const, message })

export async function prCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [verb] = args
  const decision = ownValue(DECISIONS, verb)
  if (decision) return decision(ctx, args.slice(1))
  const { positional, flags } = parseArgs(args, ["wait", "limit", "pr"])
  if (positional.length !== 1 || flags.pr === true || (verb !== "read" && verb !== "watch"))
    return bad(USAGE)
  if (verb === "read" && flags.stale === true) return ok(await readStale(ctx))
  const named = await namedRequest(ctx, flags.pr)
  if (!named.ok) return named
  const { request } = named.data
  return verb === "read" ? readCmd(ctx, request) : watchOn(ctx, request, flags)
}
