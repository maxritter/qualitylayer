// build start [--task <task>] · build done [--defer "<why>"]: this session takes the approved
// Plan's build; the build is ready and Verify starts. Thin parsing over core/next.ts.
// build start --agent | --fresh: a session of its own builds it · build schedule and its verbs.

import { buildDoneVerb, buildStartVerb } from "../../core/next.ts"
import { ownValue } from "../../core/own-value.ts"
import { withManagedRunNext } from "../../core/run/bind.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { buildLaunch, launchReply } from "./build-launch.ts"
import {
  listSchedules,
  reschedule,
  SCHEDULE_USAGE,
  schedule,
  startNow,
  unschedule,
} from "./build-schedules.ts"
import {
  LAUNCH_USAGE,
  type LaunchOptions,
  launchFiles,
  startBody,
  takeLaunchOptions,
} from "./launch-options.ts"
import { askServer } from "./local-server.ts"
import { withTaskExtras } from "./next.ts"
import { parseArgs, strictArgs } from "./shared.ts"

const LAUNCH_FLAGS = [
  "agent",
  "model",
  "effort",
  "workers",
  "branch",
  "worktree",
  "attach",
] as const

export const BUILD_USAGE: Record<string, string> = {
  start: `qualitylayer build start [--task <task>] · build start --agent <id> | --fresh [--task <task>] ${LAUNCH_USAGE} [--attach <file>]...`,
  done: 'qualitylayer build done [--defer "<why>"]',
  ...SCHEDULE_USAGE,
}

export const buildSubUsage = (sub: string | undefined): string | null =>
  ownValue(BUILD_USAGE, sub) ?? null

const bad = (message: string): Result<never> => err({ code: "bad_args", message })
const usage = (sub: string) => bad(`usage: ${BUILD_USAGE[sub]}`)

function elsewhereArgs(args: string[]): Result<{ options: LaunchOptions; asked?: string }> {
  const taken = takeLaunchOptions(args, LAUNCH_FLAGS)
  if (!taken.ok) return taken
  const { options, rest } = taken.data
  const parsed = strictArgs(rest, BUILD_USAGE.start as string, {
    values: ["asked"],
    switches: ["fresh"],
    max: 0,
  })
  if (!parsed.ok) return parsed
  return options.agent === undefined && !parsed.data.on("fresh")
    ? bad(
        "These choices start a new session: add --agent <id>, or --fresh for the task's Builder. Without them this session builds.",
      )
    : ok({ options, asked: parsed.data.values.asked })
}

/** A build in a new session: `--agent` names it, `--fresh` takes the task's Builder. */
async function startElsewhere(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const chosen = elsewhereArgs(args)
  if (!chosen.ok) return chosen
  const { options, asked } = chosen.data
  const files = await launchFiles(ctx, options.attach)
  if (!files.ok) return files
  const launch = await buildLaunch(ctx, options, asked)
  if (!launch.ok) return launch
  const started = await askServer(
    ctx,
    "/api/agent-runs",
    startBody(launch.data.request, files.data),
  )
  return started.ok
    ? ok({
        ...launchReply(launch.data),
        run: started.data.id,
        message: `The build of ${launch.data.task.slug} runs in its own session. This session does not build it.`,
      })
    : startRefusal(started)
}

/** The server's words for the App's "Start anyway" button, with what the command line has instead. */
function startRefusal(refused: Extract<Result<unknown>, { ok: false }>): Result<never> {
  const { message } = refused.error
  return message.includes("Start anyway")
    ? bad(
        `${message.split(" Choose Start anyway")[0]} Start it with --worktree, or pass --asked "<the person's words>" once they want the branch changed all the same.`,
      )
    : refused
}

async function done(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const { positional, flags } = parseArgs(args, ["defer"])
  if (
    positional.length > 0 ||
    flags.defer === true ||
    (typeof flags.defer === "string" && flags.defer.trim() === "")
  )
    return usage("done")
  const defer = typeof flags.defer === "string" ? flags.defer.trim() : null
  return withManagedRunNext(ctx, [], async (bound) =>
    withTaskExtras(bound, await buildDoneVerb(bound, defer)),
  )
}

function start(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  if (args.length > 0) return startElsewhere(ctx, args)
  // A planning run refuses to build: its approved Plan's build starts from the App.
  return withManagedRunNext(ctx, ["--implement"], async (bound) =>
    withTaskExtras(bound, await buildStartVerb(bound)),
  )
}

const SUBS: Record<string, (ctx: Ctx, args: string[]) => Promise<Result<unknown>>> = {
  start,
  done,
  schedule,
  schedules: listSchedules,
  reschedule,
  "start-now": startNow,
  unschedule,
}

export async function buildCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub = "", ...rest] = args
  const run = Object.hasOwn(SUBS, sub) ? SUBS[sub] : undefined
  return run ? run(ctx, rest) : bad(`usage: ${Object.values(BUILD_USAGE).join(" · ")}`)
}
