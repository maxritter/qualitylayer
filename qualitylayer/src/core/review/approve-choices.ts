// How the three ways to approve stand for a task: what each needs, and why one is off.

import type { Ctx } from "../../ctx.ts"
import { baseBranchRefusal, baseWhenOn } from "../git/branch.ts"
import { holdsNothing } from "../git/second-code.ts"
import { pullRequestState } from "../ship/choice.ts"
import { commandsFor, ghInstalled, wrongBranch } from "../ship/pull-request.ts"
import type { Task } from "../task/store.ts"
import type { ApproveChoices } from "./summary.ts"

async function whyNot(ctx: Ctx, task: Task, branch: string | null): Promise<string | null> {
  if (!ghInstalled(ctx)) return "gh is not installed here"
  if (branch === null) return "The checkout is on no branch"
  if (await holdsNothing(ctx, task)) return "No code changed, so there is nothing to merge"
  return wrongBranch(task, branch)
}

/** The three ways to approve: `gh` and the right branch decide the first; the third is the same push and pull request by hand. */
export async function approveChoices(
  ctx: Ctx,
  task: Task,
  branch: string | null,
): Promise<ApproveChoices> {
  const gh = ghInstalled(ctx)
  const commands = branch !== null ? await commandsFor(ctx, task, branch) : []
  // On the base branch there is no branch to open a pull request from, and Approve would push the base.
  const base = gh && branch !== null ? await baseWhenOn(ctx, task) : null
  const reason =
    base !== null ? baseBranchRefusal(task, base).reason : await whyNot(ctx, task, branch)
  return {
    pullRequest: { ok: reason === null, reason },
    branch,
    commands,
    text: commands.join("\n"),
    lastError: (await pullRequestState(ctx, task))?.error ?? null,
  }
}
