// `done`: the build is finished. Thin parsing over core/done/done.ts; when nothing is missing the
// person's review opens where they read it.

import { resolve } from "node:path"
import { doneVerb } from "../../core/done/done.ts"
import type { DoneOptions, DoneReply, PointCommand } from "../../core/done/types.ts"
import { factoryChanged } from "../../core/factory-runtime/factory-changed.ts"
import { stageGateHold } from "../../core/factory-runtime/stage-hold.ts"
import { pinnedRunOf } from "../../core/factory-runtime/stage-text.ts"
import { withManagedRunNext } from "../../core/run/bind.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { watchEnvironment } from "./environment.ts"
import { pointsOf } from "./evidence-args.ts"
import { requireTask, strictArgs } from "./shared.ts"
import { showStop } from "./stop-shown.ts"

export const DONE_USAGE =
  'qualitylayer done [--prove "<n>[,<n>]: <command>"]... [--leave "<id>" --why "<why>"] [--fixed "<id>"] [--to <stage> --why "<why>"]   (--prove: commands that show sentences of Done means, run with the checks; --to: the way on where your factory has several; at a stage of a factory of your own also [--attempt <id>] [--output <file>] [--not-run "<why>"])'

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

async function handedIn(ctx: Ctx, options: DoneOptions) {
  const task = await requireTask(ctx)
  if (task.ok) await watchEnvironment(ctx, await pinnedRunOf(ctx, task.data))
  const reply = await shown(ctx, await doneVerb(ctx, options))
  const changed = reply.ok && task.ok ? await factoryChanged(ctx, task.data) : null
  return reply.ok && changed !== null
    ? ok({ ...reply.data, say: `${reply.data.say}\n\n${changed}` })
    : reply
}

/** Every `--prove "1,2: bun test login"`, and the arguments without them. */
function commandsGiven(args: readonly string[]): Result<{ prove: PointCommand[]; rest: string[] }> {
  const prove: PointCommand[] = []
  const rest: string[] = []
  for (let at = 0; at < args.length; at++) {
    const arg = args[at] ?? ""
    if (arg !== "--prove" && !arg.startsWith("--prove=")) {
      rest.push(arg)
      continue
    }
    const given = arg === "--prove" ? (args[++at] ?? "") : arg.slice("--prove=".length)
    const [named = "", ...words] = given.split(":")
    const points = pointsOf(named)
    const command = words.join(":").trim()
    if (points === null || command === "")
      return bad(
        `--prove takes the points and the command that shows them: --prove "1,2: <command>"`,
      )
    prove.push({ points, command })
  }
  return ok({ prove, rest })
}

/** What the command was given, or what is wrong with it. */
async function optionsOf(ctx: Ctx, args: string[]): Promise<Result<DoneOptions>> {
  const given = commandsGiven(args)
  if (!given.ok) return given
  const { prove, rest } = given.data
  const parsed = strictArgs(rest, DONE_USAGE, {
    values: ["leave", "to", "why", "fixed", "attempt", "output", "not-run"],
    max: 0,
  })
  if (!parsed.ok) return parsed
  const { leave, to, why, fixed, attempt, output: file, "not-run": notRun } = parsed.data.values
  const reasoned = [leave, to].filter((each) => each !== undefined).length
  if (reasoned !== (why?.trim() ? 1 : 0))
    return bad(
      `Each --why goes with one --leave, which stays open, or one --to, the way on: ${DONE_USAGE}`,
    )
  const output =
    file === undefined
      ? undefined
      : (await ctx.fs.readFile(resolve(ctx.env.cwd(), file)).catch(() => "")).trim()
  if (output === "") return bad(`Nothing to read in ${file}.`)
  return ok({
    ...(leave !== undefined && why !== undefined ? { leave: { what: leave, why } } : {}),
    ...(to !== undefined && why !== undefined ? { way: { to, why } } : {}),
    ...(fixed === undefined ? {} : { fixed }),
    ...(prove.length === 0 ? {} : { prove }),
    ...(attempt === undefined ? {} : { attemptId: attempt }),
    ...(output === undefined ? {} : { output: output.slice(0, OUTPUT_MAX) }),
    ...(notRun === undefined ? {} : { notRun }),
  })
}

export async function doneCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const options = await optionsOf(ctx, args)
  if (!options.ok) return options
  // The App's run is checked under its lock and let go: the checks take minutes, and Stop needs it.
  let bound = ctx
  const held = await withManagedRunNext(ctx, [], async (at) => {
    bound = at
    return ok({})
  })
  return held.ok ? handedIn(bound, options.data) : held
}
