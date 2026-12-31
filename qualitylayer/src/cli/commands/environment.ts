// environment up · status · down: the running product the task's factory declares, for the agent that
// builds it. Reviewers get the same one from `done` (factory-runtime/stage-environment.ts).

import { resolve } from "node:path"
import { parseArgs } from "node:util"
import { environmentDown } from "../../core/environment/down.ts"
import { notItsWorktree } from "../../core/environment/place.ts"
import {
  type EnvironmentState,
  environmentView,
  readEnvironment,
} from "../../core/environment/state.ts"
import { environmentUp } from "../../core/environment/up.ts"
import { whereLines } from "../../core/environment/words.ts"
import { askAgain, whatFailed } from "../../core/factory-runtime/stage-environment.ts"
import { pinnedRunOf } from "../../core/factory-runtime/stage-text.ts"
import { ownValue } from "../../core/own-value.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { ensureCockpit } from "../../server/lock.ts"
import { requireTask } from "./shared.ts"

export const ENVIRONMENT_USAGE =
  "qualitylayer environment up [--folder <part>=<path>]... | status | down"

const bad = (message: string) => err({ code: "bad_args", message })

/**
 * The local server stops an environment nobody uses, and what a start that died left behind: it runs
 * before a command starts one.
 */
export async function watchEnvironment(ctx: Ctx, run: ResolvedFactoryRun | null): Promise<void> {
  if (run?.pinnedSpec.environment) await ensureCockpit(ctx, { explicit: false }).catch(() => null)
}

/** Each `--folder api=../api-fix` as the folder of that part. */
async function namedFolders(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  given: readonly string[],
): Promise<Result<Record<string, string>>> {
  const folders: Record<string, string> = {}
  for (const each of given) {
    const at = each.indexOf("=")
    const part = run.pinnedSpec.environment?.parts.find(({ id }) => id === each.slice(0, at))
    if (at < 1 || !part || part.shared) return bad(`usage: ${ENVIRONMENT_USAGE}`)
    const folder = resolve(ctx.env.cwd(), each.slice(at + 1))
    const problem = await notItsWorktree(ctx, task.repoRoot, part, folder)
    if (problem !== null) return bad(problem)
    folders[part.id] = folder
  }
  return ok(folders)
}

function reply(ctx: Ctx, state: EnvironmentState, message: string): Result<unknown> {
  const view = environmentView(state, ctx.clock.now())
  return ok({ ...view, message: [message, ...whereLines(state)].join("\n") })
}

async function up(ctx: Ctx, task: Task, run: ResolvedFactoryRun, given: readonly string[]) {
  const folders = await namedFolders(ctx, task, run, given)
  if (!folders.ok) return folders
  await watchEnvironment(ctx, run)
  const state = await environmentUp(ctx, task, run, folders.data)
  const failed = whatFailed(state)
  if (state === null || failed !== null) {
    const log = state?.parts.find((part) => part.state === "failed")?.log
    return bad([failed ?? "It did not start.", log ? `Its whole log: ${log}` : ""].join("\n"))
  }
  const again = await askAgain(ctx, task)
  const copied = Object.keys(state.copied ?? {})
  const words =
    again.length > 0
      ? `It runs. The next \`qualitylayer done\` asks for ${again.join(", ")} again.`
      : "It runs on the code as it is now."
  const until = `Copied for it, and removed when it stops: ${copied.join(", ")}`
  return reply(ctx, state, copied.length > 0 ? `${words}\n${until}` : words)
}

async function status(ctx: Ctx, task: Task): Promise<Result<unknown>> {
  const state = await readEnvironment(ctx, task.runtimeDir)
  if (state === null) return ok({ state: "stopped", parts: [], message: "It is not started." })
  const view = environmentView(state, ctx.clock.now())
  if (view.state === "running") return reply(ctx, state, "It runs.")
  const message = {
    starting: "It is starting.",
    failed: whatFailed(state) ?? "",
    stopped: "It is not running.",
  }[view.state]
  return ok({ ...view, message })
}

async function down(ctx: Ctx, task: Task): Promise<Result<unknown>> {
  await environmentDown(ctx, task.runtimeDir)
  return ok({ state: "stopped", message: "What this task started is stopped. Shared parts stay." })
}

function argsOf(args: string[]) {
  try {
    const options = { folder: { type: "string", multiple: true } } as const
    const { positionals, values } = parseArgs({ args, options, allowPositionals: true })
    return positionals.length > 1 ? null : { verb: positionals[0] ?? "", ...values }
  } catch {
    return null
  }
}

export async function environmentCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const { verb = "", folder = [] } = argsOf(args) ?? {}
  const verbs = { up, ...(folder.length === 0 ? { status, down } : {}) }
  const act = ownValue(verbs, verb)
  if (act === undefined) return bad(`usage: ${ENVIRONMENT_USAGE}`)
  const task = await requireTask(ctx)
  if (!task.ok) return task
  const run = await pinnedRunOf(ctx, task.data)
  return run?.pinnedSpec.environment
    ? act(ctx, task.data, run, folder)
    : bad("The factory of this task declares no environment (`x-qualitylayer.environment`).")
}
