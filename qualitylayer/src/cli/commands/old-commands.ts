// Until version 17: sessions started with 16.0 still type its step commands. Each does what does that
// today, or says that nothing is left to do.

import { doneMeansOf } from "../../core/docs/done-means.ts"
import { ownValue } from "../../core/own-value.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { documentExportCmd } from "./document-export.ts"
import { doneCmd } from "./done.ts"
import { addEvidenceCmd } from "./evidence-add.ts"
import { documentShareCmd } from "./share.ts"
import { requireTask } from "./shared.ts"
import { takeoverCmd } from "./task-takeover.ts"

type Handler = (ctx: Ctx, args: string[]) => Promise<Result<unknown>>

const done: Handler = (ctx) => doneCmd(ctx, [])

const gone: Handler = async () =>
  ok({
    message:
      "Nothing to do: this command is gone. Build the change and test it, then run `qualitylayer done`.",
    then_do: "qualitylayer next",
  })

/** `check step A2 -- <command>`: the command proves the points that step stood for. */
const check: Handler = async (ctx, args) => {
  const dash = args.indexOf("--")
  if (args[0] !== "step" || dash === -1)
    return args[0] === "task" || args[0] === "slice" ? gone(ctx, args) : done(ctx, args)
  const task = await requireTask(ctx)
  if (!task.ok) return task
  const steps = args.slice(1, dash).map((step) => step.toUpperCase())
  const points = (await doneMeansOf(ctx, task.data)).filter((point) =>
    point.steps?.some((step) => steps.includes(step.toUpperCase())),
  )
  if (points.length === 0) return gone(ctx, args)
  let last: Result<unknown> = await gone(ctx, args)
  for (const { n } of points)
    last = await addEvidenceCmd(ctx, ["--point", String(n), ...args.slice(dash)])
  return last
}

/** `verify keep-red "<why>" --check "<command>"`; without a command `done` names the red ones. */
function keepRed(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const at = args.indexOf("--check")
  const why = (at === -1 ? args : args.slice(0, at)).join(" ")
  return at === -1 || why === ""
    ? done(ctx, [])
    : doneCmd(ctx, ["--leave", `check:${args[at + 1] ?? ""}`, "--why", why])
}

/** `verify export` and `verify share` stay; what checked and judged the change is `done`. */
export const verifyCmd: Handler = async (ctx, [sub = "", ...rest]) => {
  if (sub === "export") return documentExportCmd(ctx, "verify", rest)
  if (sub === "share") return documentShareCmd(ctx, "verify", rest)
  return sub === "keep-red" ? keepRed(ctx, rest) : done(ctx, [])
}

const OLD: Record<string, Handler> = { brief: gone, card: gone, validate: gone, check }

export const oldCommand = (name: string): Handler => ownValue(OLD, name) ?? gone

/** `chat build`, its `--file` and its `--stop`. */
export const chatBuild = async (): Promise<Result<unknown>> =>
  ok({
    message:
      "Nothing to do: this command is gone. Build the change as you normally do, with your own helpers. A helper it started ends with `qualitylayer progress done --agent <id>`.",
  })

/** `build start` and `build done` without options. */
export const buildStart: Handler = (ctx) => takeoverCmd(ctx, [])
export const buildDone: Handler = done
