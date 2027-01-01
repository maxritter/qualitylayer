// A part of a large change builds in a copy of its repository of its own: making it with the part's task in
// it, finding it again after a failed start, and preparing it before its agent starts.

import type { Ctx } from "../../ctx.ts"
import { type RepoRef, resolveRepo } from "../paths.ts"
import { runDir } from "../run/registry.ts"
import { setUpWorktree } from "../run/worktree-setup.ts"
import type { Task } from "../task/store.ts"
import { provision } from "./card-task.ts"
import { shippedParents } from "./dispatch-eligible.ts"
import { copyRun, dropCopy, openCopy, partStart } from "./dispatch-place.ts"
import { type Claim, type Ledger, record } from "./store.ts"
import type { BoardCard } from "./types.ts"

/** The checkout an earlier attempt chose, while it is still there. */
export async function pinnedCheckout(ctx: Ctx, repo: RepoRef, card: BoardCard, root: string) {
  const pinned = await resolveRepo({
    ...ctx,
    env: { cwd: () => root, get: (key) => ctx.env.get(key) },
  })
  if (!pinned.ok || (pinned.data.id !== repo.id && !card.repository))
    throw Error("The selected checkout is no longer available. Restore it and retry.")
  return pinned.data
}

/** A part of a large change builds in a new copy of its repository, and its task is made there. */
export async function provisionPart(
  ctx: Ctx,
  repo: RepoRef,
  {
    db,
    card,
    claim,
    save,
  }: { db: Ledger; card: BoardCard; claim: Claim; save: () => Promise<void> },
) {
  const tasks = await shippedParents(ctx, repo, db, card)
  const start = tasks && (await partStart(ctx, repo, card, tasks))
  if (!start) throw Error("What this part waits for moved. Retry its start.")
  const copy = await openCopy(ctx, start, { key: claim.key, title: card.title })
  claim.root = copy.root
  record(db, "QualityLayer", `Prepared a copy for ${card.id}`, ctx.clock.now(), card)
  await save()
  try {
    return await provision(ctx, copy, card, db)
  } catch (cause) {
    await dropCopy(ctx, start.place, copy)
    claim.root = repo.root
    throw cause
  }
}

/** What the task's factory runs in a new copy, before its agent starts there. */
export async function setUpCopy(ctx: Ctx, task: Task, key: string): Promise<void> {
  const run = copyRun(key)
  await ctx.fs.mkdir(runDir(ctx.home, run))
  await setUpWorktree(ctx, run, { works: "worktree", cwd: task.repoRoot, task }, () => {})
}
