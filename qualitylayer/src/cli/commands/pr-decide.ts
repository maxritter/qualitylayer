// What is decided about a task's pull requests. By the person, proven by their words: handing a held review
// thread to the agent (`pr hand`, a comment in it is by someone who cannot write to the repository), leaving
// what waits (`pr leave`), and that a change was merged (`pr merged`). By either: a hold, and which requests
// of other repositories belong to the task (`--pr` names one of them to the other commands).

import { landingView } from "../../core/ship/landing.ts"
import { unreadWords } from "../../core/ship/pr-address.ts"
import { addRequest, isBeside, prFlag, requestTask } from "../../core/ship/pr-beside.ts"
import { handThread } from "../../core/ship/pr-hand.ts"
import { dropHeld, holdRequest, liftHold } from "../../core/ship/pr-hold.ts"
import { followPullRequest, leavePullRequest } from "../../core/ship/pr-life.ts"
import { storedUrl } from "../../core/ship/pull-request.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { postMarkMerged } from "../../server/api.ts"
import { requireOwnTask, strictArgs } from "./shared.ts"
import { decidedTask } from "./task-lifecycle.ts"

const HAND = 'qualitylayer pr hand <thread-id> [--pr <request>] --asked "<the person\'s words>"'
const LEAVE = 'qualitylayer pr leave [--pr <request>] --asked "<the person\'s words>"'
const HOLD =
  'qualitylayer pr hold "<what it waits for>" [--pr <request>] [--asked "<the person\'s words>"]'
const UNHOLD = 'qualitylayer pr unhold [--pr <request>] [--asked "<the person\'s words>"]'
const ADD = "qualitylayer pr add <address> [--first | --any-order]"
const DROP = 'qualitylayer pr drop <request> [--asked "<the person\'s words>"]'
const MERGED = 'qualitylayer pr merged --asked "<the person\'s words>"'

export const DECISION_USAGE =
  `       ${HAND}   (hand the agent a review thread or comment held because its writer cannot write to the repository, as Hand to agent in the App does)\n` +
  `       ${LEAVE}   (what waits on the open pull request now stops asking; something new asks again)\n` +
  `       ${HOLD}   (nothing asks, wakes you or merges until it is lifted)\n` +
  `       ${UNHOLD}   (one the person set needs their words)\n` +
  `       ${ADD}   (a pull request of this task in another repository: it merges after the task's own, with --first before it, with --any-order whenever)\n` +
  `       ${DROP}   (stop following it; one the person holds needs their words)\n` +
  `       ${MERGED}   (the change was merged where Git and GitHub do not show it)`

type Named = { task: Task; request: Task }

/** The session's task and the request of it that is named; its own when none is. `decided` proves the person's words. */
export async function namedRequest(
  ctx: Ctx,
  which: string | undefined,
  decided?: { asked: string | undefined; what: string },
): Promise<Result<Named>> {
  const task = await (decided ? decidedTask(ctx, decided.asked, decided.what) : requireOwnTask(ctx))
  if (!task.ok) return task
  const request = await requestTask(ctx, task.data, which)
  return request.ok ? ok({ task: task.data, request: request.data }) : request
}

async function handCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, HAND, { values: ["asked", "pr"] })
  if (!parsed.ok) return parsed
  const { asked, pr } = parsed.data.values
  const [thread] = parsed.data.words
  if (!thread) return err({ code: "bad_args", message: `usage: ${HAND}` })
  const named = await namedRequest(ctx, pr, { asked, what: "hands a held comment to the agent" })
  if (!named.ok) return named
  const { task, request } = named.data
  const handed = await handThread(ctx, request, thread)
  if (!handed.ok) return handed
  const read = `\`qualitylayer pr read --task ${task.slug}${prFlag(request)}\``
  const run = isBeside(request)
    ? `${read} for its words`
    : `\`qualitylayer next --task ${task.slug}\` for a thread's triage, or ${read} for a comment outside the threads`
  return ok({
    handed: handed.data.thread,
    by: handed.data.by,
    instructions: `Handed over on the person's word. Run ${run}. Hand over only what the person names to you.`,
  })
}

async function leaveCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, LEAVE, { values: ["asked", "pr"], max: 0 })
  if (!parsed.ok) return parsed
  const { asked, pr } = parsed.data.values
  const named = await namedRequest(ctx, pr, { asked, what: "leaves what a pull request asks" })
  if (!named.ok) return named
  const left = await leavePullRequest(ctx, named.data.request)
  if (!left.ok) return left
  return ok({
    task: named.data.task.slug,
    left: true,
    message: "What waits there now stops asking. A new thread, check or request asks again.",
  })
}

/** The person's own when their words come with it, else the agent's. */
const byWhom = (asked: string | undefined, what: string) =>
  asked === undefined
    ? { by: "agent" as const, decided: undefined }
    : { by: "person" as const, decided: { asked, what } }

async function holdCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, HOLD, { values: ["asked", "pr"] })
  if (!parsed.ok) return parsed
  const { asked, pr } = parsed.data.values
  const { by, decided } = byWhom(asked, "puts a pull request on hold")
  const named = await namedRequest(ctx, pr, decided)
  if (!named.ok) return named
  const { task, request } = named.data
  const held = await holdRequest(ctx, request, { reason: parsed.data.words[0], by })
  if (!held.ok) return held
  const words = by === "person" ? ' --asked "<the person\'s words>"' : ""
  const lift = `qualitylayer pr unhold --task ${task.slug}${prFlag(request)}${words}`
  const message = `On hold. Nothing asks, wakes you or merges until \`${lift}\`.`
  return ok({ task: task.slug, hold: held.data, message })
}

async function unholdCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, UNHOLD, { values: ["asked", "pr"], max: 0 })
  if (!parsed.ok) return parsed
  const { asked, pr } = parsed.data.values
  const { by, decided } = byWhom(asked, "lifts the hold on a pull request")
  const named = await namedRequest(ctx, pr, decided)
  if (!named.ok) return named
  const lifted = await liftHold(ctx, named.data.request, by)
  if (!lifted.ok) return lifted
  const message = "The hold is lifted: the pull request is followed as before."
  return ok({ task: named.data.task.slug, message })
}

async function addCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, ADD, { switches: ["first", "any-order"] })
  if (!parsed.ok) return parsed
  const { words, on } = parsed.data
  const task = await requireOwnTask(ctx)
  if (!task.ok) return task
  const whenever = on("any-order") ? "any" : "after"
  const order = on("first") ? "before" : whenever
  const added = await addRequest(ctx, task.data, words[0] ?? "", order)
  if (!added.ok) return added
  const record = await followPullRequest(ctx, added.data)
  const url = (await storedUrl(ctx, added.data)) ?? ""
  return ok({
    task: task.data.slug,
    pull_request: url,
    order,
    message: record === null ? unreadWords(url) : "The task follows this pull request too.",
  })
}

async function dropCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, DROP, { values: ["asked"] })
  if (!parsed.ok) return parsed
  const { by, decided } = byWhom(parsed.data.values.asked, "stops following a pull request")
  const named = await namedRequest(ctx, parsed.data.words[0] ?? "", decided)
  if (!named.ok) return named
  const dropped = await dropHeld(ctx, named.data.request, by)
  if (!dropped.ok) return dropped
  return ok({ task: named.data.task.slug, message: "It is no longer followed." })
}

async function mergedCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, MERGED, { values: ["asked"], max: 0 })
  if (!parsed.ok) return parsed
  const task = await decidedTask(ctx, parsed.data.values.asked, "marks a change as merged")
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

export const DECISIONS: Record<string, (ctx: Ctx, args: string[]) => Promise<Result<unknown>>> = {
  hand: handCmd,
  leave: leaveCmd,
  hold: holdCmd,
  unhold: unholdCmd,
  add: addCmd,
  drop: dropCmd,
  merged: mergedCmd,
}
