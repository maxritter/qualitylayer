// progress "<line>" [--agent <id>]: one line on what is being done, the agent's own or a helper's
// (`--agent`); `progress done --agent <id>` says the helper is over, so the App stops showing it as running.

import { taskAtHand } from "../../core/done/at-hand.ts"
import { buildStarted, noteBuilder } from "../../core/done/build.ts"
import { reportBuild, reportProgress } from "../../core/helpers.ts"
import { BUILD_STAGES } from "../../core/next/shared.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { parseArgs, requireTask } from "./shared.ts"

const USAGE = 'usage: qualitylayer progress "<line>" [--agent <id>]'

async function reportHelperProgress(
  ctx: Ctx,
  agent: string,
  line: string,
): Promise<Result<unknown>> {
  if (!(await reportProgress(ctx, agent, line)))
    return err({ code: "bad_args", message: `no running agent is called ${agent}` })
  return ok({ recorded: true, agent })
}

export async function progressCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  // Until version 17: the `--for T<n>` of a session started with 16.0 is read and not used.
  const { positional, flags } = parseArgs(args, ["for", "agent"])
  const line = positional.join(" ").trim()
  if (line === "" || flags.agent === true) return err({ code: "bad_args", message: USAGE })
  if (typeof flags.agent === "string") return reportHelperProgress(ctx, flags.agent, line)
  const seen = await requireTask(ctx)
  const builds = !seen.ok || BUILD_STAGES.includes(seen.data.stage)
  const task = builds ? await taskAtHand(ctx) : seen
  if (!task.ok) return task
  if (task.data.stage === "implement" && !(await buildStarted(ctx, task.data)))
    await noteBuilder(ctx, task.data)
  const recorded = await reportBuild(ctx, task.data, line)
  return ok({
    task_id: `${task.data.repoId}~${task.data.slug}`,
    step: task.data.stage,
    recorded,
  })
}
