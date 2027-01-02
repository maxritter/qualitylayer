// `qualitylayer tasks --wait`: an agent that looks after several tasks waits here until one of them
// needs somebody, fails or ends. The files of the tasks wake it; nothing polls.

import { taskNow } from "../../core/board/origin.ts"
import { readLedger } from "../../core/board/store.ts"
import { near } from "../../core/factory/near-name.ts"
import { projectRuntimeDir, type RepoRef, resolveRepo } from "../../core/paths.ts"
import { listRuns } from "../../core/run/registry.ts"
import { waitForRuntimeChange, waitSliceMs } from "../../core/run/watch-runtime.ts"
import { shipStatePath } from "../../core/ship/closing-record.ts"
import { openQuestion } from "../../core/task/question-store.ts"
import { readEvents } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { listAllTasks, type TaskSummary, taskSummary } from "../../server/api.ts"
import { locate } from "../../server/api-projects.ts"
import { cockpitUrl, liveLock } from "../../server/lock.ts"
import { statusOf } from "../../ui/live-status.ts"
import { strictArgs } from "./shared.ts"

const WAIT_USAGE = "qualitylayer tasks --wait [<task>...] [--after <time>] [--wait-seconds <n>]"
const OVER_NEXT = "qualitylayer tasks"

/** The tasks a wait looks at now, and whether a queued card of the Board will still open one. */
type Look = { tasks: TaskSummary[]; coming: boolean }

/** The named tasks of any repository. */
async function named(ctx: Ctx, names: readonly string[]): Promise<Result<() => Promise<Look>>> {
  const all = await listAllTasks(ctx)
  const slugs = all.map((task) => task.slug)
  const unknown = names.find((name) => !slugs.includes(name))
  if (unknown) {
    const close = near(unknown, slugs, 6)
    return err({
      code: "bad_args",
      message: `No task is called ${unknown}.${close ? ` Did you mean "${close}"?` : ""} \`qualitylayer tasks --all\` lists them.`,
    })
  }
  const ids = names.flatMap((name) => all.find((task) => task.slug === name)?.id ?? [])
  return ok(async () => ({ tasks: await summaries(ctx, ids), coming: false }))
}

async function summaries(ctx: Ctx, ids: readonly string[]): Promise<TaskSummary[]> {
  const read = await Promise.all(ids.map((id) => taskSummary(ctx, id).catch(() => null)))
  return read.flatMap((each) => (each?.ok ? each.data : []))
}

/** Every task of this repository but the caller's own, and the parts its Board builds in other ones. */
async function around(ctx: Ctx, repo: RepoRef, own: string | undefined): Promise<Look> {
  const { cards, paused } = await readLedger(ctx, repo)
  const here = await listAllTasks(ctx, repo.id)
  const known = new Set(here.map(({ id }) => id))
  const away = cards.flatMap(({ task, remote }) =>
    task && !remote && !known.has(task) ? task : [],
  )
  const tasks = [...here, ...(await summaries(ctx, away))].filter(({ id }) => id !== own)
  return { tasks, coming: !paused && cards.some(({ state }) => state === "scheduled") }
}

/** The agent session that runs for the task, as `sessions list` names it. */
const sessionOf = (ctx: Ctx, id: string): string | null =>
  listRuns(ctx.home).findLast(
    (run) =>
      run.status !== "stopped" &&
      run.status !== "failed" &&
      (run.task ?? (run.purpose.kind === "task" ? run.purpose.task : null)) === id,
  )?.id ?? null

const ASKS = new Set(["needs-you", "your-move"])

/** A task that waits for the person asks them itself: whoever watches it says where, once. */
async function asksItself(ctx: Ctx, id: string): Promise<string> {
  const lock = await liveLock(ctx).catch(() => null)
  const where = lock === null ? "its page in the QualityLayer App" : cockpitUrl(lock, id)
  return `It asks the person itself. Tell them in one line that it is ready, with ${where}, and ask nothing about it here. \`qualitylayer inbox show ${id}\` shows it.`
}

/** When the task shipped, or its records last said something. */
async function lastSign(ctx: Ctx, runtimeDir: string): Promise<number> {
  const shipped = await ctx.fs
    .readFile(shipStatePath({ runtimeDir }))
    .then((text) => Number(JSON.parse(text).shipped))
    .catch(() => Number.NaN)
  if (Number.isFinite(shipped)) return shipped
  return Number((await readEvents(ctx, { runtimeDir })).at(-1)?.ts ?? 0)
}

/** The task when it needs somebody, failed or ended, with when; null while agents work on it. */
async function heardOf(ctx: Ctx, summary: TaskSummary) {
  const { id, slug } = summary
  const { state, row } = statusOf(summary, ctx.clock.now())
  const found = row.group === "running" ? null : await locate(ctx, id)
  if (!found?.ok) return null
  const { runtimeDir } = found.data.task
  const done = row.group === "shipped"
  const open = done ? null : await openQuestion(ctx, { runtimeDir }).catch(() => null)
  const since = done ? null : (open?.asked ?? summary.waitingSince)
  return {
    done,
    at: since ?? (await lastSign(ctx, runtimeDir)),
    reply: {
      task: slug,
      status: state,
      waits_for: done ? null : row.words,
      question: open?.question ?? summary.live?.question?.text ?? null,
      since: since ? new Date(since).toISOString() : null,
      session: sessionOf(ctx, id),
      ...(ASKS.has(state) ? { say: await asksItself(ctx, id) } : {}),
      ...(done || ASKS.has(state) ? {} : { next: "qualitylayer sessions list" }),
    },
  }
}

type Wait = {
  words: readonly string[]
  look: () => Promise<Look>
  after: number | undefined
  endedAfter: number
}

/** The oldest news since `after`; "none" when nothing is open or will open, null to go on waiting. */
async function news(ctx: Ctx, { look, words, after = 0, endedAfter }: Wait) {
  const { tasks, coming } = await look()
  const heard = await Promise.all(tasks.map((task) => heardOf(ctx, task)))
  const [first] = heard
    .flatMap((each) => each ?? [])
    .filter(({ done, at }) => at > (done ? endedAfter : after))
    .sort((a, b) => a.at - b.at)
  if (first) {
    const again = waitOn(words, first.at)
    return { next: again, ...first.reply, wait_on: again }
  }
  return coming || heard.some((each) => !each?.done) ? null : NONE
}

/** Between two of its own steps a task asks for a moment: only what still stands after this is news. */
const MOMENT_MS = 2_000

async function settledNews(ctx: Ctx, wait: Wait) {
  const first = await news(ctx, wait)
  if (first === null || !ASKS.has(first.status)) return first
  await ctx.clock.sleep(MOMENT_MS)
  return news(ctx, wait)
}

const NONE = { task: null, status: "none", next: OVER_NEXT }
/** The same wait without the news just told: what came since is never missed, nor told twice. */
const waitOn = (words: readonly string[], at: number) =>
  ["qualitylayer tasks --wait", ...words, "--after", new Date(at).toISOString()].join(" ")

const badTime = (value: string) =>
  err({
    code: "bad_args",
    message: `--after takes the time a wait answered with, such as ${new Date(0).toISOString()}, not ${value}.`,
  })

/** `tasks --wait`: returns as soon as one of the tasks needs somebody, fails or ends. */
export async function waitCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, WAIT_USAGE, {
    switches: ["wait"],
    values: ["wait-seconds", "after"],
    max: Number.POSITIVE_INFINITY,
  })
  if (!parsed.ok) return parsed
  const { words, values } = parsed.data
  const after = values.after === undefined ? undefined : Date.parse(values.after)
  if (Number.isNaN(after)) return badTime(String(values.after))
  const looked = await lookFor(ctx, words)
  if (!looked.ok) return looked
  const { look, dirs } = looked.data
  // A task named here may be over already; of all the others only what ends from now on is news.
  const wait = {
    words,
    look,
    after,
    endedAfter: after ?? (words.length > 0 ? -1 : ctx.clock.now()),
  }
  const seconds = values["wait-seconds"]
  const slice = waitSliceMs(ctx, seconds === undefined ? undefined : Number(seconds))
  const found = await waitForRuntimeChange(dirs, () => settledNews(ctx, wait), slice)
  const again = ["qualitylayer tasks", ...args].join(" ")
  return ok(found ?? { task: null, status: "working", next: again })
}

/** What a wait looks at, and the folders whose changes wake it; the Board's own tells of a part that opens. */
async function lookFor(ctx: Ctx, words: readonly string[]) {
  const repo = words.length === 0 ? await resolveRepo(ctx) : null
  if (repo && !repo.ok) return repo
  const own = repo ? await taskNow(ctx, repo.data) : undefined
  const look = repo ? ok(() => around(ctx, repo.data, own)) : await named(ctx, words)
  if (!look.ok) return look
  const { tasks } = await look.data()
  const open = tasks.filter((task) => statusOf(task, ctx.clock.now()).row.group !== "shipped")
  const found = await Promise.all(open.map(({ id }) => locate(ctx, id)))
  const dirs = found.flatMap((each) => (each.ok ? each.data.task.runtimeDir : []))
  return ok({
    look: look.data,
    dirs: [...(repo ? [projectRuntimeDir(ctx, repo.data.id)] : []), ...dirs],
  })
}
