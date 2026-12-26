// limit add --for T<n> "<limit>" · limit list: a limit the build or its reviews could not remove,
// recorded for Review (core/limits.ts). Thin parsing; nothing stops.

import { agentFileOf } from "../../core/docs/names.ts"
import { addLimit, LIMIT_MAX, readLimits } from "../../core/limits.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { parseArgs, requireTask } from "./shared.ts"

const USAGE =
  'usage: qualitylayer limit add [--for T<n>] "<the limit, one plain sentence>" · limit list'

export async function limitCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub, ...rest] = args
  if (sub !== "add" && sub !== "list") return err({ code: "bad_args", message: USAGE })
  const task = await requireTask(ctx)
  if (!task.ok) return task
  if (sub === "list") return ok({ limits: await readLimits(ctx, task.data) })
  const { positional, flags } = parseArgs(rest, ["for"])
  const added = await addLimit(ctx, task.data, {
    for: typeof flags.for === "string" ? flags.for : undefined,
    text: positional.join(" "),
  })
  if (!added.ok) return added
  const long = positional.join(" ").replace(/\s+/g, " ").trim().length > LIMIT_MAX
  return ok({
    limits: added.data,
    ...(long
      ? {
          warnings: [
            `the limit was over ${LIMIT_MAX} characters and was cut at a word; keep a limit to one plain sentence`,
          ],
        }
      : {}),
    then_do: `Implement lists it under Known limits. A limit outside this task is also a follow-up: name its owner under Notes in ${agentFileOf("implement")}. Nothing stops: go on with the build.`,
  })
}
