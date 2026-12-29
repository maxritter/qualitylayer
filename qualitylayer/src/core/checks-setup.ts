// What a run of the project checks starts from: the commands, the code as it is, and the runner that
// leaves out what other sessions have lying in the checkout.

import { type Ctx, err, ok } from "../ctx.ts"
import { readCheckProgress } from "./check-progress.ts"
import { commandsFor } from "./checks-commands.ts"
import { notRunReason } from "./checks-messages.ts"
import { type CommandRunner, type Ran, shortRev } from "./checks-runner.ts"
import { buildRevision } from "./gate/revision.ts"
import { foreignLooseEdits } from "./git/session-edits.ts"
import { onSliceTree } from "./git/slice-tree.ts"
import { taskFiles } from "./git/task-change.ts"
import type { Task } from "./task/store.ts"

export const noCommandsError = () =>
  err({ code: "bad_args", message: "the Plan names no `**Project checks:**` commands" })

export async function prepareLockedCheckContext(ctx: Ctx, task: Task) {
  await readCheckProgress(ctx, task)
  const commands = await commandsFor(ctx, task)
  if (!commands.ok) return commands
  if (commands.data.now.length === 0) return noCommandsError()
  const rev = await shortRev(ctx, task)
  const base = rev === "no-commit" ? "no commit" : `base ${rev}`
  const commit = await ctx.git.run(task.repoRoot, ["rev-parse", "HEAD"])
  return ok({
    commands: commands.data,
    rev,
    base,
    head: commit.code === 0 ? commit.stdout.trim() : undefined,
    revision: await buildRevision(ctx, task).catch(() => rev),
    workingTree: `working tree (${base})`,
  })
}

export async function isolatedRunner(
  ctx: Ctx,
  task: Task,
  runner: CommandRunner,
): Promise<CommandRunner> {
  const { own } = await taskFiles(ctx, task)
  const repo = { id: task.repoId, root: task.repoRoot }
  return onSliceTree(task, own, runner, {
    notRun: (ran: Ran, command, cwd) => notRunReason(ctx, command, cwd, ran),
    theirs: (paths) => foreignLooseEdits(ctx, repo, task.slug, paths),
  })
}
