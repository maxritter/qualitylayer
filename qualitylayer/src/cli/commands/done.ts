// `done`: the build is finished. Thin parsing over core/done/done.ts; when nothing is missing the
// person's review opens where they read it.

import { resolve } from "node:path"
import { doneVerb } from "../../core/done/done.ts"
import type { DoneReply } from "../../core/done/types.ts"
import { factoryChanged } from "../../core/factory-runtime/factory-changed.ts"
import { stageGateHold } from "../../core/factory-runtime/stage-hold.ts"
import { pinnedRunOf } from "../../core/factory-runtime/stage-text.ts"
import { withManagedRunNext } from "../../core/run/bind.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { watchEnvironment } from "./environment.ts"
import { requireTask, strictArgs } from "./shared.ts"
import { showStop } from "./stop-shown.ts"

export const DONE_USAGE =
  'qualitylayer done [--leave "<id>" --why "<why>"] [--fixed "<id>"]   (at a stage of a factory of your own also [--attempt <id>] [--output <file>] [--not-run "<why>"])'

/** A stage's output is a record to read, not a log. */
const OUTPUT_MAX = 20_000

const bad = (message: string) => err({ code: "bad_args", message })

/** What just opened for the person: the review of the change, or the decision on a factory's own stage. */
async function opened(ctx: Ctx, task: Task, { kind }: DoneReply): Promise<string | null> {
  if (kind === "ready") return task.stage === "verify" ? "review the finished change" : null
  const hold = kind === "waiting" ? stageGateHold(await pinnedRunOf(ctx, task)) : null
  return hold === null || hold.gate.kind === "publish" ? null : `read ${hold.stage.displayName}`
}

/** Its page comes up for the person, and the reply says where they read it. */
async function shown(ctx: Ctx, reply: Result<DoneReply>): Promise<Result<DoneReply>> {
  if (!reply.ok) return reply
  const task = await requireTask(ctx)
  const what = task.ok ? await opened(ctx, task.data, reply.data) : null
  if (!task.ok || what === null) return reply
  const { words } = await showStop(ctx, task.data, what)
  return ok({ ...reply.data, say: `${reply.data.say} ${words}` })
}

async function handedIn(ctx: Ctx, options: Parameters<typeof doneVerb>[1]) {
  const task = await requireTask(ctx)
  if (task.ok) await watchEnvironment(ctx, await pinnedRunOf(ctx, task.data))
  const reply = await shown(ctx, await doneVerb(ctx, options))
  const changed = reply.ok && task.ok ? await factoryChanged(ctx, task.data) : null
  return reply.ok && changed !== null
    ? ok({ ...reply.data, say: `${reply.data.say}\n\n${changed}` })
    : reply
}

export async function doneCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, DONE_USAGE, {
    values: ["leave", "why", "fixed", "attempt", "output", "not-run"],
    max: 0,
  })
  if (!parsed.ok) return parsed
  const { leave, why, fixed, attempt, output: file, "not-run": notRun } = parsed.data.values
  if ((leave === undefined) !== (why === undefined))
    return bad(`Name what stays open and why: ${DONE_USAGE}`)
  const output =
    file === undefined
      ? undefined
      : (await ctx.fs.readFile(resolve(ctx.env.cwd(), file)).catch(() => "")).trim()
  if (output === "") return bad(`Nothing to read in ${file}.`)
  const options = {
    ...(leave !== undefined && why !== undefined ? { leave: { what: leave, why } } : {}),
    ...(fixed === undefined ? {} : { fixed }),
    ...(attempt === undefined ? {} : { attemptId: attempt }),
    ...(output === undefined ? {} : { output: output.slice(0, OUTPUT_MAX) }),
    ...(notRun === undefined ? {} : { notRun }),
  }
  // The App's run is checked under its lock and let go: the checks take minutes, and Stop needs it.
  let bound = ctx
  const held = await withManagedRunNext(ctx, [], async (at) => {
    bound = at
    return ok({})
  })
  return held.ok ? handedIn(bound, options) : held
}
