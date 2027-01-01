// `build schedule` and its verbs: an approved Plan's build that starts later, in the App's own
// schedules.

import { taskNames } from "../../core/run/asked-about.ts"
import type { ScheduledBuildSummary } from "../../core/run/build-schedule.ts"
import { personAsked } from "../../core/run/person-asked.ts"
import { sessionCaller } from "../../core/run/session-caller.ts"
import { answersTo } from "../../core/task/session-commands.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { type BuildLaunch, buildLaunch } from "./build-launch.ts"
import { LAUNCH_USAGE, takeLaunchOptions } from "./launch-options.ts"
import { askServer } from "./local-server.ts"
import { strictArgs, withTask } from "./shared.ts"

const ASKED = `--asked "<the person's words>"`
export const SCHEDULE_USAGE = {
  schedule: `qualitylayer build schedule [<task>] --at <ISO time> [--agent <id>] ${LAUNCH_USAGE}`,
  schedules: "qualitylayer build schedules",
  reschedule: `qualitylayer build reschedule <task> --at <ISO time> [${ASKED}]   (a schedule you set yourself needs no words)`,
  "start-now": `qualitylayer build start-now <task> [${ASKED}]   (a schedule you set yourself needs no words)`,
  unschedule: `qualitylayer build unschedule <task> [${ASKED}]   (a schedule you set yourself needs no words)`,
}

const LAUNCH_FLAGS = ["agent", "model", "effort", "workers", "branch", "worktree"] as const

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

const two = (part: number) => String(part).padStart(2, "0")

/** Whether that minute exists: 30 February, and the hour the clocks skip, turn into another one. */
function onTheClock(minute: string, offset: string | undefined, at: number): boolean {
  if (offset !== undefined) return new Date(`${minute}Z`).toJSON()?.startsWith(minute) === true
  const local = new Date(at)
  const day = `${local.getFullYear()}-${two(local.getMonth() + 1)}-${two(local.getDate())}`
  return minute === `${day}T${two(local.getHours())}:${two(local.getMinutes())}`
}

/** An ISO time; without an offset it is this computer's own. */
function startTime(value: string | undefined): Result<number> {
  const iso = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(
    value ?? "",
  )
  const at = iso ? Date.parse(iso[0]) : Number.NaN
  return iso && Number.isFinite(at) && onTheClock(iso[1] ?? "", iso[2], at)
    ? ok(at)
    : bad("--at takes an ISO time, such as 2026-12-24T06:30 or 2026-12-24T06:30+01:00.")
}

const scheduleRow = (row: ScheduledBuildSummary) => ({
  task: row.taskSlug,
  title: row.taskTitle,
  state: row.state,
  at: new Date(row.startAt).toISOString(),
  agent: row.agent,
  ...(row.model ? { model: row.model } : {}),
  effort: row.effort,
  works: row.works,
  ...(row.branch ? { branch: row.branch } : {}),
  ...(row.reason ? { reason: row.reason } : {}),
  ...(row.runId ? { run: row.runId } : {}),
})

export async function schedule(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const taken = takeLaunchOptions(args, LAUNCH_FLAGS)
  if (!taken.ok) return taken
  const parsed = strictArgs(taken.data.rest, SCHEDULE_USAGE.schedule as string, {
    values: ["at", "asked"],
  })
  if (!parsed.ok) return parsed
  const { words, values } = parsed.data
  const at = startTime(values.at)
  if (!at.ok) return at
  const launch = await buildLaunch(
    words[0] ? withTask(ctx, words[0]) : ctx,
    taken.data.options,
    values.asked,
  )
  if (!launch.ok) return launch
  return keepSchedule(ctx, launch.data, at.data, values.asked)
}

async function keepSchedule(
  ctx: Ctx,
  { id, request }: BuildLaunch,
  startAt: number,
  quote: string | undefined,
): Promise<Result<unknown>> {
  const replaces = await mayReplace(ctx, id, quote)
  if (!replaces.ok) return replaces
  const kept = await askServer(ctx, "/api/schedules/command/create", {
    taskId: id,
    replaces: replaces.data,
    startAt,
    model: request.settings?.model ?? "",
    effort: request.settings?.effort ?? "",
    ...(request.workers ? { workers: request.workers } : {}),
    request,
  })
  return kept.ok
    ? ok({
        ...scheduleRow(kept.data.schedule as ScheduledBuildSummary),
        message: `${SET}, while QualityLayer runs on this computer.`,
      })
    : kept
}

async function schedules(ctx: Ctx): Promise<Result<ScheduledBuildSummary[]>> {
  const read = await askServer(ctx, "/api/schedules")
  return read.ok ? ok((read.data.schedules ?? []) as ScheduledBuildSummary[]) : read
}

export async function listSchedules(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  if (args.length > 0) return bad(`usage: ${SCHEDULE_USAGE.schedules}`)
  const read = await schedules(ctx)
  if (!read.ok) return read
  const line = (row: ScheduledBuildSummary) =>
    [
      row.taskSlug,
      `${row.state} ${new Date(row.startAt).toLocaleString("sv-SE").slice(0, 16)}`,
      [row.agent, row.model, row.effort].filter(Boolean).join(" "),
      row.branch ?? "current branch",
      ...(row.reason ? [row.reason] : []),
    ].join(" · ")
  return {
    ok: true,
    data: { schedules: read.data.map(scheduleRow) },
    terminalText: read.data.map(line).join("\n") || "No build is scheduled.",
  }
}

/** One saved schedule, by the task's name or its whole id. */
function savedSchedule(
  rows: readonly ScheduledBuildSummary[],
  name: string,
): Result<ScheduledBuildSummary> {
  const found = rows.filter((row) => row.taskId === name || row.taskSlug === name)
  const [only] = found
  if (only === undefined) return bad(`No build of ${name} is scheduled.`)
  return found.length === 1
    ? ok(only)
    : bad(`Several projects have ${name}: name one of ${found.map((r) => r.taskId).join(", ")}.`)
}

const scheduleNames = (row: ScheduledBuildSummary): string[] =>
  taskNames({ repoId: row.repoId, slug: row.taskSlug, title: row.taskTitle })

const SET = "The build starts then by itself"
/** The server and the chat write down the same command a moment apart. */
const SAME_MOMENT_MS = 60_000

/** Whether this very chat set the schedule, by its own record; one the App touched since is the person's. */
async function setHere(ctx: Ctx, row: ScheduledBuildSummary): Promise<boolean> {
  const caller = sessionCaller(ctx)
  if (!caller.ok || caller.data === null || row.changedBy !== "command") return false
  const own = await answersTo(ctx, caller.data, {
    asks: /\bbuild schedule\b/,
    says: new RegExp(SET),
  })
  return own.some(
    ({ at, text }) => text.includes(row.taskSlug) && Math.abs(at - row.createdAt) < SAME_MOMENT_MS,
  )
}

/** A schedule another session or the person set is the person's: changing it takes their words about it. */
const allowChange = async (
  ctx: Ctx,
  row: ScheduledBuildSummary,
  rows: readonly ScheduledBuildSummary[],
  wish: { quote: string | undefined; what: string },
): Promise<Result<unknown>> =>
  (await setHere(ctx, row))
    ? ok(null)
    : personAsked(ctx, {
        ...wish,
        about: {
          task: row.taskId,
          names: scheduleNames(row),
          others: async () => {
            const others = rows.filter((other) => other !== row)
            return { names: others.flatMap(scheduleNames), several: others.length > 0 }
          },
        },
      })

/** Whether the task has a schedule this one takes the place of; a first one needs no words. */
async function mayReplace(
  ctx: Ctx,
  taskId: string,
  quote: string | undefined,
): Promise<Result<boolean>> {
  const read = await schedules(ctx)
  if (!read.ok) return read
  const row = read.data.find((entry) => entry.taskId === taskId)
  if (row === undefined) return ok(false)
  const wish = { quote, what: "replaces a scheduled build" }
  const allowed = await allowChange(ctx, row, read.data, wish)
  return allowed.ok ? ok(true) : allowed
}

const CHANGES = {
  cancel: "cancels a scheduled build",
  "start-now": "starts a scheduled build early",
  reschedule: "moves a scheduled build",
}

async function change(
  ctx: Ctx,
  action: keyof typeof CHANGES,
  { name, quote }: Named,
  more: { startAt?: number } = {},
) {
  const read = await schedules(ctx)
  if (!read.ok) return read
  const saved = savedSchedule(read.data, name)
  if (!saved.ok) return saved
  const wish = { quote, what: CHANGES[action] }
  const allowed = await allowChange(ctx, saved.data, read.data, wish)
  if (!allowed.ok) return allowed
  const { taskId, taskSlug } = saved.data
  const changed = await askServer(ctx, `/api/schedules/command/${action}`, { taskId, ...more })
  return changed.ok ? ok({ taskSlug, reply: changed.data }) : changed
}

type Named = { name: string; quote: string | undefined; at: string | undefined }

/** The one task a verb names, with the person's words for it. */
function taskNamed(args: string[], verb: "start-now" | "unschedule" | "reschedule"): Result<Named> {
  const parsed = strictArgs(args, SCHEDULE_USAGE[verb], {
    values: verb === "reschedule" ? ["at", "asked"] : ["asked"],
  })
  if (!parsed.ok) return parsed
  const { words, values } = parsed.data
  return words[0]
    ? ok({ name: words[0], quote: values.asked, at: values.at })
    : bad(`usage: ${SCHEDULE_USAGE[verb]}`)
}

export async function reschedule(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const name = taskNamed(args, "reschedule")
  if (!name.ok) return name
  const at = startTime(name.data.at)
  if (!at.ok) return at
  const changed = await change(ctx, "reschedule", name.data, { startAt: at.data })
  return changed.ok
    ? ok(scheduleRow(changed.data.reply.schedule as ScheduledBuildSummary))
    : changed
}

export async function startNow(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const name = taskNamed(args, "start-now")
  if (!name.ok) return name
  const changed = await change(ctx, "start-now", name.data)
  if (!changed.ok) return changed
  const row = changed.data.reply.schedule as ScheduledBuildSummary
  return row.state === "started"
    ? ok(scheduleRow(row))
    : bad(row.reason ?? "The build did not start.")
}

export async function unschedule(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const name = taskNamed(args, "unschedule")
  if (!name.ok) return name
  const changed = await change(ctx, "cancel", name.data)
  return changed.ok
    ? ok({ task: changed.data.taskSlug, cancelled: changed.data.reply.cancelled })
    : changed
}
