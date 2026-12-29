// `qualitylayer task takeover [<task>] [--task <slug>] [--force]`:
// this session works on the task from now on, and gets its text.

import { withManagedRunNext } from "../../core/run/bind.ts"
import { takeoverTask } from "../../core/task/takeover.ts"
import { type Ctx, err, type Result } from "../../ctx.ts"
import { extractTaskFlag, parseArgs } from "./shared.ts"

const TAKEOVER_USAGE = "usage: qualitylayer task takeover [<task>] [--task <slug>] [--force]"

export async function takeoverCmd(ctx: Ctx, rawArgs: string[]): Promise<Result<unknown>> {
  const extracted = extractTaskFlag(rawArgs)
  if (extracted.bad) return err({ code: "bad_args", message: "--task needs a task slug" })
  const { positional, flags } = parseArgs(extracted.args, [])
  if (
    positional.length > 1 ||
    Object.keys(flags).some((name) => name !== "force") ||
    (flags.force !== undefined && flags.force !== true)
  ) {
    return err({ code: "bad_args", message: TAKEOVER_USAGE })
  }
  const positionalSlug = positional[0]?.trim()
  const flagSlug = extracted.slug ?? ctx.invocationTask
  if (positionalSlug && flagSlug && positionalSlug !== flagSlug) {
    return err({
      code: "bad_args",
      message: `pass either <task> or --task <slug>, not two different tasks (${positionalSlug} vs ${flagSlug})`,
    })
  }
  return withManagedRunNext(ctx, [], (bound) =>
    takeoverTask(bound, { slug: positionalSlug || flagSlug, force: flags.force === true }),
  )
}
