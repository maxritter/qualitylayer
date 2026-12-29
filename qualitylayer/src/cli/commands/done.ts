// `done`: the build is finished. Thin parsing over core/done/done.ts; when nothing is missing the
// person's review opens where they read it.

import { resolve } from "node:path"
import { doneVerb } from "../../core/done/done.ts"
import type { DoneReply } from "../../core/done/types.ts"
import { withManagedRunNext } from "../../core/run/bind.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { requireTask, strictArgs } from "./shared.ts"
import { showStop } from "./stop-shown.ts"

export const DONE_USAGE =
  'qualitylayer done [--leave "<id>" --why "<why>"] [--attempt <id>] [--output <file>] [--not-run "<why>"]'

/** A stage's output is a record to read, not a log. */
const OUTPUT_MAX = 20_000

const bad = (message: string) => err({ code: "bad_args", message })

/** The review just opened: its page comes up for the person, and the reply says where they read it. */
async function shown(ctx: Ctx, reply: Result<DoneReply>): Promise<Result<DoneReply>> {
  if (!reply.ok || reply.data.kind !== "ready") return reply
  const task = await requireTask(ctx)
  if (!task.ok || task.data.stage !== "verify") return reply
  const { words } = await showStop(ctx, task.data, "review the finished change")
  return ok({ ...reply.data, say: `${reply.data.say} ${words}` })
}

export async function doneCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, DONE_USAGE, {
    values: ["leave", "why", "attempt", "output", "not-run"],
    max: 0,
  })
  if (!parsed.ok) return parsed
  const { leave, why, attempt, output: file, "not-run": notRun } = parsed.data.values
  if ((leave === undefined) !== (why === undefined))
    return bad(`Name what stays open and why: ${DONE_USAGE}`)
  const output =
    file === undefined
      ? undefined
      : (await ctx.fs.readFile(resolve(ctx.env.cwd(), file)).catch(() => "")).trim()
  if (output === "") return bad(`Nothing to read in ${file}.`)
  const options = {
    ...(leave !== undefined && why !== undefined ? { leave: { what: leave, why } } : {}),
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
  return held.ok ? shown(bound, await doneVerb(bound, options)) : held
}
