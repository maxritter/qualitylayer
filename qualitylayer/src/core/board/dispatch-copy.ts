// A part of a large change builds in a copy of its repository of its own: making it with the part's task in
// it, and preparing it before its agent starts. Each step is found done by a start that goes on with it.

import type { Ctx } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import { runDir } from "../run/registry.ts"
import { setUpWorktree } from "../run/worktree-setup.ts"
import { registerProject, type Task } from "../task/store.ts"
import { provision } from "./card-task.ts"
import { partStart } from "./dispatch-from.ts"
import { copyRun, dropCopy, openCopy } from "./dispatch-place.ts"
import { linkedTask } from "./progress.ts"
import type { Claim, Ledger } from "./store.ts"
import type { BoardCard } from "./types.ts"

/** The part's task in its copy; both are made once for a start, whatever stops it in between. */
export async function provisionPart(
  ctx: Ctx,
  repo: RepoRef,
  { db, card, claim }: { db: Ledger; card: BoardCard; claim: Claim },
): Promise<Task> {
  if (card.task) {
    const made = await linkedTask(ctx, repo, card.task)
    if (!made) throw Error("The linked task is unavailable here. Restore its checkout and retry.")
    return made
  }
  const start = await partStart(ctx, repo, db, card)
  if (start === null || "waits" in start)
    throw Error("What this part waits for moved. Retry its start.")
  const copy = await openCopy(ctx, start, { key: claim.key, title: card.title })
  try {
    // Known first: a factory the part names is read from the checkout registered for it.
    await registerProject(ctx, copy)
    return await provision(ctx, copy, card, db, claim.key)
  } catch (cause) {
    await dropCopy(ctx, start.place, copy)
    // The next attempt makes another copy.
    claim.key = ""
    throw cause
  }
}

/** What the task's factory runs in a new copy before its agent starts there, once for the task. */
export async function setUpCopy(ctx: Ctx, task: Task): Promise<void> {
  const run = copyRun(`${task.repoId}~${task.slug}`)
  await ctx.fs.mkdir(runDir(ctx.home, run))
  await setUpWorktree(ctx, run, { works: "worktree", cwd: task.repoRoot, task }, () => {})
}
