// Checkout resolution, revision inspection, and isolated judge setup for `runCheck`.

import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { readCheckProgress } from "./check-progress.ts"
import { commandsFor } from "./checks-commands.ts"
import { withOwnEdits } from "./checks-keys.ts"
import { notRunReason } from "./checks-messages.ts"
import {
  type CheckScope,
  type CommandRunner,
  type Ran,
  scopeName,
  shortRev,
} from "./checks-runner.ts"
import { buildOwnPaths, buildRevision } from "./gate/revision.ts"
import { implementRepository } from "./git/implement-repository.ts"
import { foreignLooseEdits } from "./git/session-edits.ts"
import { onSliceTree, ownFiles } from "./git/slice-tree.ts"
import { selectedReviewCandidate } from "./review-candidate.ts"
import type { Task } from "./task/store.ts"

export const noCommandsError = (scope: CheckScope) =>
  err({
    code: "bad_args",
    message:
      scope.kind === "all"
        ? "the Plan names no `**Project checks:**` commands"
        : `${scopeName(scope)} names no command to run`,
  })

async function checkCheckout(
  ctx: Ctx,
  task: Task,
  repository?: string,
): Promise<Result<{ checkout: Task; additionalRoot?: string }>> {
  if (repository === undefined) return ok({ checkout: task })
  const allowed = await implementRepository(ctx, task, repository)
  if (!allowed.ok) return allowed
  const { id, root } = allowed.data
  return ok({ checkout: { ...task, repoRoot: root, repoId: id }, additionalRoot: root })
}

async function checkRevision(ctx: Ctx, task: Task, checkout: Task, additionalRoot?: string) {
  const rev = await shortRev(ctx, checkout)
  const base = rev === "no-commit" ? "no commit" : `base ${rev}`
  const commit = await ctx.git.run(checkout.repoRoot, ["rev-parse", "HEAD"])
  const head = commit.code === 0 ? commit.stdout.trim() : undefined
  if (additionalRoot !== undefined) {
    if (head === undefined)
      return err({ code: "bad_args", message: "The additional checkout has no readable HEAD." })
    return ok({
      rev,
      base,
      head,
      revision: head,
      workingTree: `working tree in ${additionalRoot} (${base})`,
    })
  }
  const revision = await buildRevision(ctx, task).catch(() => rev)
  return ok({ rev, base, head, revision, workingTree: `working tree (${base})` })
}

export async function prepareLockedCheckContext(
  ctx: Ctx,
  task: Task,
  params: { scope: CheckScope; repository?: string; candidateId?: string },
) {
  const { scope, repository, candidateId } = params
  const selected = task.stage === "verify" ? await selectedReviewCandidate(ctx, task) : null
  if (selected?.id !== candidateId)
    return err({
      code: "bad_args",
      message: "The selected review commit changed. Run the check on the current candidate.",
    })
  const resolved = await checkCheckout(ctx, task, repository)
  if (!resolved.ok) return resolved
  const { checkout, additionalRoot } = resolved.data
  await readCheckProgress(ctx, task)
  const current = await commandsFor(ctx, task, scope)
  if (!current.ok || current.data.now.length === 0)
    return current.ok ? noCommandsError(scope) : current
  const checkedRevision = await checkRevision(ctx, task, checkout, additionalRoot)
  if (!checkedRevision.ok) return checkedRevision
  return ok({
    checkout,
    additionalRoot,
    commands: current.data,
    ...checkedRevision.data,
  })
}

export async function buildIsolatedJudge(
  ctx: Ctx,
  task: Task,
  params: {
    scope: CheckScope
    runner: CommandRunner
    skipIsolation: boolean
    whose: "task" | "slice"
  },
): Promise<{ judge: CommandRunner; hasOwnScope: boolean }> {
  const { scope, runner, skipIsolation, whose } = params
  const named = skipIsolation
    ? null
    : scope.kind === "all"
      ? await buildOwnPaths(ctx, task).catch(() => null)
      : await ownFiles(ctx, task, scope)
  if (named === null) return { judge: runner, hasOwnScope: false }
  const repoIds = { id: task.repoId, root: task.repoRoot }
  const own = await withOwnEdits(ctx, task, named)
  const notRunIn = (ran: Ran, command: string, cwd: string) => notRunReason(ctx, command, cwd, ran)
  const theirs = (paths: string[]) => foreignLooseEdits(ctx, repoIds, task.slug, paths)
  return {
    judge: onSliceTree(task, own, runner, { notRun: notRunIn, theirs, whose }),
    hasOwnScope: true,
  }
}
