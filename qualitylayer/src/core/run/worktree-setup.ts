// A factory's `setup` in a new worktree: once, before an agent starts there. It is a command of the
// factory like its checks, so it runs as the task was started with it and with the same reduced environment.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { chosenParameters } from "../factory/task-settings.ts"
import { type Ran, runBounded } from "../factory-runtime/bounded-process.ts"
import { shellArgv } from "../factory-runtime/check-command-line.ts"
import { buildScrubbedCheckEnv, withOwnScripts } from "../factory-runtime/component-commands.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import type { Task } from "../task/store.ts"
import { runDir } from "./registry.ts"
import { appendRunHostLog } from "./registry-host.ts"

const MAX_MINUTES = 30
/** What of its output the run's log keeps. */
const LOG_LINES = 400

const linesOf = ({ stdout, stderr }: Ran): string[] =>
  `${stdout}\n${stderr}`.split(/\r?\n/).filter((line) => line.trim() !== "")

/** The command and its last line in one sentence. */
function failure(command: string, ran: Ran): string {
  const how = ran.timedOut ? `took more than ${MAX_MINUTES} minutes` : `ended with ${ran.exitCode}`
  const last = linesOf(ran).at(-1)
  return `The factory's setup \`${command}\` ${how}, so no agent started${last ? `: ${last.trim().slice(0, 300)}` : "."}`
}

/** Runs the setup of the task's factory in the run's new worktree; throws with the reason when it fails. */
export async function setUpWorktree(
  ctx: Ctx,
  run: string,
  { works, cwd, task }: { works: string; cwd: string; task?: Pick<Task, "runtimeDir"> },
  begins: () => void,
): Promise<void> {
  if (works !== "worktree" || !task) return
  const factory = await readTaskFactoryRun(ctx, task.runtimeDir)
  const command = factory?.pinnedSpec.setup
  if (!factory || command === undefined) return
  // A start that is tried again after a later failure finds its worktree ready.
  const done = join(runDir(ctx.home, run), "setup-done")
  if (await ctx.fs.exists(done)) return
  begins()
  appendRunHostLog(ctx.home, run, `setup: ${command}`)
  const ran = await withOwnScripts(command, factory.pinnedTexts, (line) =>
    runBounded(
      ctx,
      shellArgv({ command: line, repoRoot: cwd, params: chosenParameters(factory) }, ""),
      {
        cwd,
        env: buildScrubbedCheckEnv(ctx.env, { metadata: { QL_WORKTREE: cwd } }),
        timeoutMs: MAX_MINUTES * 60_000,
      },
    ),
  )
  for (const line of linesOf(ran).slice(-LOG_LINES))
    appendRunHostLog(ctx.home, run, `setup: ${line}`)
  if (ran.exitCode !== 0 || ran.timedOut) throw new Error(failure(command, ran))
  await ctx.fs.writeFile(done, "")
}
