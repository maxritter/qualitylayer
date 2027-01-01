// `qualitylayer tasks --wait`: an agent that looks after several tasks waits here until one of them
// needs somebody, fails or ends. The files of the tasks wake it; nothing polls.

import { near } from "../../core/factory/near-name.ts"
import { resolveRepo } from "../../core/paths.ts"
import { listRuns } from "../../core/run/registry.ts"
import { waitForRuntimeChange, waitSliceMs } from "../../core/run/watch-runtime.ts"
import { openQuestion } from "../../core/task/question-store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { listAllTasks, taskSummary } from "../../server/api.ts"
import { locate } from "../../server/api-projects.ts"
import { statusOf } from "../../ui/live-status.ts"
import { strictArgs } from "./shared.ts"

const WAIT_USAGE = "qualitylayer tasks --wait [<task>...] [--wait-seconds <n>]"

type Watched = { id: string; slug: string; dir: string }

const OVER_NEXT = "qualitylayer tasks"

/** The named tasks of any repository, or every open one of this one. */
async function watched(ctx: Ctx, names: readonly string[]): Promise<Result<Watched[]>> {
  const repo = names.length === 0 ? await resolveRepo(ctx) : null
  if (repo && !repo.ok) return repo
  const all = await listAllTasks(ctx, repo?.ok ? repo.data.id : undefined)
  const slugs = all.map((task) => task.slug)
  const unknown = names.find((name) => !slugs.includes(name))
  if (unknown) {
    const close = near(unknown, slugs, 6)
    return err({
      code: "bad_args",
      message: `No task is called ${unknown}.${close ? ` Did you mean "${close}"?` : ""} \`qualitylayer tasks --all\` lists them.`,
    })
  }
  const now = ctx.clock.now()
  const chosen =
    names.length > 0
      ? names.flatMap((name) => all.find((task) => task.slug === name) ?? [])
      : all.filter((task) => statusOf(task, now).row.group !== "shipped")
  return ok(
    await Promise.all(
      chosen.map(async ({ id, slug }) => {
        const found = await locate(ctx, id)
        return { id, slug, dir: found.ok ? found.data.task.runtimeDir : "" }
      }),
    ),
  )
}

/** The agent session that runs for the task, as `sessions list` names it. */
const sessionOf = (ctx: Ctx, id: string): string | null =>
  listRuns(ctx.home).findLast(
    (run) =>
      run.status !== "stopped" &&
      run.status !== "failed" &&
      (run.task ?? (run.purpose.kind === "task" ? run.purpose.task : null)) === id,
  )?.id ?? null

function nextStep(state: string, slug: string): string {
  if (state === "done") return OVER_NEXT
  return state === "needs-you" || state === "your-move"
    ? `qualitylayer inbox show ${slug}`
    : "qualitylayer sessions list"
}

/** The task as soon as it needs somebody, failed or ended; null while agents work on it. */
async function waitingOn(ctx: Ctx, { id, slug, dir }: Watched) {
  const summary = await taskSummary(ctx, id).catch(() => null)
  const gone = { task: slug, status: "done", waits_for: null, question: null, since: null }
  if (summary === null) return null
  if (!summary.ok) return { ...gone, session: null, next: OVER_NEXT }
  const { state, row } = statusOf(summary.data, ctx.clock.now())
  if (row.group === "running") return null
  const done = row.group === "shipped"
  const open = done ? null : await openQuestion(ctx, { runtimeDir: dir }).catch(() => null)
  const since = done ? null : (open?.asked ?? summary.data.waitingSince)
  return {
    task: slug,
    status: state,
    waits_for: done ? null : row.words,
    question: open?.question ?? summary.data.live?.question?.text ?? null,
    since: since ? new Date(since).toISOString() : null,
    session: sessionOf(ctx, id),
    next: nextStep(state, slug),
  }
}

/** `tasks --wait`: returns as soon as one of the tasks needs somebody, fails or ends. */
export async function waitCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, WAIT_USAGE, {
    switches: ["wait"],
    values: ["wait-seconds"],
    max: Number.POSITIVE_INFINITY,
  })
  if (!parsed.ok) return parsed
  const { words, values } = parsed.data
  const tasks = await watched(ctx, words)
  if (!tasks.ok) return tasks
  const ready = async () => {
    for (const task of tasks.data) {
      const found = await waitingOn(ctx, task)
      if (found) return found
    }
    return null
  }
  const seconds = values["wait-seconds"]
  const slice = waitSliceMs(ctx, seconds === undefined ? undefined : Number(seconds))
  const dirs = tasks.data.flatMap((task) => task.dir || [])
  const again = ["qualitylayer tasks", ...args].join(" ")
  const none = { task: null, status: "none", next: OVER_NEXT }
  const found = tasks.data.length === 0 ? none : await waitForRuntimeChange(dirs, ready, slice)
  return ok(found ?? { task: null, status: "working", next: again })
}
