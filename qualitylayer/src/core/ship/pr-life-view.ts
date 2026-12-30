// The pull request as the App and the agent see it: what is kept of it, what of that waits on the person,
// and the task's other ones beside it. Nothing here asks a host.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { readRecord } from "./landing-record.ts"
import { readByGh } from "./pr-address.ts"
import { askingOf, settledThreads } from "./pr-asking.ts"
import { isBeside, mergesAfter, requestTasks } from "./pr-beside.ts"
import {
  askedPath,
  commitsAhead,
  keptTime,
  lacksApproved,
  leftPath,
  unpushedCommits,
} from "./pr-life-state.ts"
import { type PullRequestRecord, readPullRequestRecord } from "./pr-record.ts"
import { wakeField } from "./pr-wake.ts"
import { watchOf } from "./pr-watch-record.ts"
import type { PrFix, PrWaiting, PullRequestLife } from "./pr-words.ts"
import { readHere } from "./pull-request-run.ts"
import { pushTarget } from "./push-target.ts"

const NONE: PrWaiting = {
  threads: 0,
  threadIds: [],
  failing: 0,
  changes: false,
  fixReady: false,
  left: false,
  since: null,
}

/** What a push would send now: every commit the remote branch lacks, up to the checkout's own. */
async function fixOf(ctx: Ctx, task: Task, record: PullRequestRecord): Promise<PrFix | null> {
  const commits = await unpushedCommits(ctx, task, record.head)
  const head = commits?.[0]?.sha
  if (!commits || !head) return null
  const { to: places, id } = await pushTarget(ctx, task.repoRoot)
  return { head, commits: commits.map(({ sha, subject }) => ({ sha, subject })), places, to: id }
}

/**
 * What this checkout knows of a request on a host nobody reads: the commit last pushed from here, and
 * that it is over once the task's change landed (seen in Git, or marked by the person).
 */
async function knownHere(
  ctx: Ctx,
  task: Task,
  { head, base, branch, state }: PullRequestRecord,
): Promise<Pick<PullRequestRecord, "head" | "base" | "state">> {
  const landing = await readRecord(ctx, task).catch(() => null)
  const ref = `refs/remotes/origin/${branch}`
  const tip =
    branch === ""
      ? null
      : await ctx.git.run(task.repoRoot, ["rev-parse", "--verify", "--quiet", ref])
  return {
    head: tip?.code === 0 ? tip.stdout.trim() : head,
    base: base || (landing?.base ?? ""),
    state: landing?.landed ? "merged" : state,
  }
}

/** GitHub's own word stays the last one known; another host's only while a read of it stands. */
const standsAsRead = ({ url, readAt, unread }: PullRequestRecord, followed: boolean): boolean =>
  readByGh(url) || (followed && readAt > 0 && unread === undefined)

/**
 * The pull request as last read, with what waits on the person and the task's other ones beside it;
 * null for a task that has none.
 */
export async function pullRequestLife(ctx: Ctx, task: Task): Promise<PullRequestLife | null> {
  const life = await lifeOf(ctx, task)
  if (life === null) return null
  const first = life.state === "open" ? await mergesAfter(ctx, task) : null
  const others = isBeside(task) ? [] : (await requestTasks(ctx, task)).filter(isBeside)
  const beside = (await Promise.all(others.map((each) => pullRequestLife(ctx, each)))).filter(
    (each) => each !== null,
  )
  return {
    ...life,
    ...(first === null ? {} : { mergeAfter: first }),
    ...(isBeside(task) ? { order: task.beside.order } : {}),
    ...(beside.length > 0 ? { beside } : {}),
  }
}

async function lifeOf(ctx: Ctx, task: Task): Promise<PullRequestLife | null> {
  const read = await readPullRequestRecord(ctx, task)
  if (read === null) return null
  // Every list of tasks carries this: only the task's own page reads the text.
  const { text: _text, ...kept } = read
  const followed = readHere(ctx, kept.url)
  const record =
    standsAsRead(kept, followed) || isBeside(task)
      ? kept
      : { ...kept, ...(await knownHere(ctx, task, kept)) }
  const settled = (await settledThreads(ctx, task)).size
  const life = { ...record, followed, settled }
  if (record.state === "closed" || (record.state === "open" && record.hold))
    return { ...life, waiting: NONE }
  const asking = await askingOf(ctx, task, record)
  const left =
    asking.signature !== "" && (await keptTime(ctx, leftPath(task), asking.signature)) !== null
  const waiting: PrWaiting = left
    ? { ...NONE, left: true }
    : {
        ...NONE,
        threads: asking.threads.length,
        threadIds: asking.threads.map((t) => t.id),
        failing: asking.failing.length,
        changes: asking.changes,
        ...(asking.conflict ? { conflict: true } : {}),
        ...(asking.person === null ? {} : { person: asking.person }),
        since: await keptTime(ctx, askedPath(task), asking.signature),
      }
  const wake = await wakeField(ctx, task, record)
  if (record.state === "merged") return { ...life, ...wake, waiting }
  return { ...life, ...wake, ...(await workOn(ctx, task, { record, followed, waiting })) }
}

/** The agent's watch of an open request and the fix that waits for the push, and what waits because of them. */
async function workOn(
  ctx: Ctx,
  task: Task,
  at: { record: PullRequestRecord; followed: boolean; waiting: PrWaiting },
): Promise<Pick<PullRequestLife, "watch" | "fix" | "lacks" | "waiting">> {
  const { record, followed, waiting } = at
  const watch = await watchOf(ctx, task, record.url)
  const ready = followed && !isBeside(task) && (await commitsAhead(ctx, task, record.head)) > 0
  const fix = ready ? await fixOf(ctx, task, record) : null
  const lacks = !isBeside(task) && (await lacksApproved(ctx, task, record.head))
  // The failing check or the conflict the agent is fixing is its work for now, not the person's.
  const agentFixing = watch?.state === "fixing" || watch?.state === "resolving"
  const { conflict: _theirs, ...others } = waiting
  return {
    ...(watch !== null ? { watch } : {}),
    ...(fix !== null ? { fix } : {}),
    ...(lacks ? { lacks: true as const } : {}),
    waiting: { ...(agentFixing ? { ...others, failing: 0 } : waiting), fixReady: fix !== null },
  }
}
