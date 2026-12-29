// `pr watch`: the agent stays with the task's pull request until its checks pass. Thin parsing over
// core/ship/pr-watch.ts, which waits, reads the checks and counts the fix attempts.
// `pr read`: what people wrote on the task's pull request outside its review threads, for the agent.
// `pr read --stale`: the Claude Code mod's background read of every open pull request whose record
// is older than the server's poll, so the board stays current while the App is closed.
// `pr hand <thread-id>`: the person hands a held review thread (a comment in it by someone who cannot write to the
// repository) to the agent, as Hand to agent does in the App.

import { join } from "node:path"
import { readConfig } from "../../core/config.ts"
import { WorkflowStateBusy } from "../../core/lock-busy.ts"
import { ownValue } from "../../core/own-value.ts"
import { landingView } from "../../core/ship/landing.ts"
import { handThread } from "../../core/ship/pr-hand.ts"
import { followPullRequest } from "../../core/ship/pr-life.ts"
import { readPullRequestRecord } from "../../core/ship/pr-record.ts"
import { readableConversation } from "../../core/ship/pr-threads.ts"
import { type WatchAnswer, type WatchOptions, watchPullRequest } from "../../core/ship/pr-watch.ts"
import { quotedRemarks } from "../../core/ship/pr-watch-github.ts"
import { readByGh, unreadWords } from "../../core/ship/pr-words.ts"
import { ghInstalled, pullRequestOf } from "../../core/ship/pull-request.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { withFileLock } from "../../file-lock.ts"
import {
  postLeavePullRequest,
  postMarkMerged,
  shippedWithOpenPullRequest,
} from "../../server/api.ts"
import { PULL_REQUEST_POLL_MS } from "../../server/pull-request-poll.ts"
import { parseArgs, requireTask, strictArgs } from "./shared.ts"
import { decidedTask } from "./task-lifecycle.ts"

const HAND = 'qualitylayer pr hand <thread-id> --asked "<the person\'s words>"'
const LEAVE = 'qualitylayer pr leave --asked "<the person\'s words>"'
const MERGED = 'qualitylayer pr merged --asked "<the person\'s words>"'

const USAGE =
  "usage: qualitylayer pr watch [--wait <seconds>] [--limit <seconds>] [--again]   (--wait: the time before the first read, 300 by default; --limit: how long one call waits for running checks, 540 by default)\n" +
  "       qualitylayer pr read   (the comments outside the review threads, quoted; the ones held for the person are only counted)\n" +
  "       qualitylayer pr read --stale   (read again every open pull request whose record is older than two minutes)\n" +
  `       ${HAND}   (hand the agent a review thread or comment held because its writer cannot write to the repository, as Hand to agent in the App does)\n` +
  `       ${LEAVE}   (what waits on the open pull request now stops asking; something new asks again)\n` +
  `       ${MERGED}   (the change was merged where Git and GitHub do not show it)`

/** `pr hand`: the person's hand-over of a held thread, by the id they name. */
async function handCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, HAND, { values: ["asked"] })
  if (!parsed.ok) return parsed
  const { words, values } = parsed.data
  const [thread] = words
  if (!thread) return err({ code: "bad_args", message: USAGE })
  const task = await decidedTask(ctx, values.asked, "hands a held comment to the agent")
  if (!task.ok) return task
  const handed = await handThread(ctx, task.data, thread)
  if (!handed.ok) return handed
  return ok({
    handed: handed.data.thread,
    by: handed.data.by,
    instructions: `Handed over on the person's word. Run \`qualitylayer next --task ${task.data.slug}\` for a thread's triage, or \`qualitylayer pr read --task ${task.data.slug}\` for a comment outside the threads. Hand over only what the person names to you.`,
  })
}

/** The task a decision about its pull request is on, once the words are proven the person's. */
async function decidedOn(
  ctx: Ctx,
  args: string[],
  usage: string,
  what: string,
): Promise<Result<Task>> {
  const parsed = strictArgs(args, usage, { values: ["asked"], max: 0 })
  return parsed.ok ? decidedTask(ctx, parsed.data.values.asked, what) : parsed
}

async function leaveCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const task = await decidedOn(ctx, args, LEAVE, "leaves what a pull request asks")
  if (!task.ok) return task
  const left = await postLeavePullRequest(ctx, `${task.data.repoId}~${task.data.slug}`)
  if (!left.ok) return left
  return ok({
    task: task.data.slug,
    left: true,
    message: "What waits there now stops asking. A new thread, check or request asks again.",
  })
}

async function mergedCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const task = await decidedOn(ctx, args, MERGED, "marks a change as merged")
  if (!task.ok) return task
  const landing = await landingView(ctx, task.data)
  if (landing?.state === "landed")
    return ok({ task: task.data.slug, landing, message: "This change counts as merged already." })
  const marked = await postMarkMerged(ctx, `${task.data.repoId}~${task.data.slug}`, {
    scope: landing?.scope,
  })
  if (!marked.ok) return marked
  return ok({ task: task.data.slug, ...marked.data, message: "Marked as merged." })
}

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
 * Settings › Watch pull requests is off or `gh` is missing.
 */
export async function readStale(ctx: Ctx): Promise<StaleRead> {
  const none: StaleRead = { read: 0, fresh: 0, busy: 0, followed: false }
  if (!(await readConfig(ctx)).pullRequests.watch || !ghInstalled(ctx)) return none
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

/** `pr read`: the comments outside the review threads that the agent may read, newest last. */
async function readCmd(ctx: Ctx): Promise<Result<unknown>> {
  const task = await requireTask(ctx)
  if (!task.ok) return task
  const url = (await pullRequestOf(ctx, task.data))?.url
  if (url === undefined) return err({ code: "bad_args", message: "This task has no pull request." })
  if (!readByGh(url)) return err({ code: "bad_args", message: unreadWords(url) })
  const read = await readableConversation(ctx, task.data, url)
  if (read === null)
    return err({ code: "bad_args", message: "gh could not read the pull request." })
  const record = await readPullRequestRecord(ctx, task.data)
  const held = (record?.remarks ?? []).filter((remark) => remark.outside === true).length
  return ok({ url, remarks: quotedRemarks(read.remarks), held_for_the_person: held })
}

export async function prCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const decision = ownValue(DECISIONS, args[0])
  if (decision) return decision(ctx, args.slice(1))
  const { positional, flags } = parseArgs(args, ["wait", "limit"])
  if (positional[0] === "read" && positional.length === 1)
    return flags.stale === true ? ok(await readStale(ctx)) : readCmd(ctx)
  if (positional[0] !== "watch" || positional.length > 1)
    return err({ code: "bad_args", message: USAGE })
  const task = await requireTask(ctx)
  return task.ok ? watchOn(ctx, task.data, flags) : task
}

/** The person's decisions about the task's pull request. */
const DECISIONS: Record<string, (ctx: Ctx, args: string[]) => Promise<Result<unknown>>> = {
  hand: handCmd,
  leave: leaveCmd,
  merged: mergedCmd,
}
