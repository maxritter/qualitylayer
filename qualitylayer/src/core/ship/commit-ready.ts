// Whether the approved files can be committed from this checkout now (commit-approved.ts): asked before
// anything is changed.

import type { Ctx } from "../../ctx.ts"
import { currentBranch, headSha } from "../git/repo.ts"
import { gitPath } from "./commit-index.ts"
import { names, type Stopped, stop } from "./commit-stopped.ts"
import type { CommitInput } from "./commit-undo.ts"
import { changedSince } from "./file-contents.ts"

export const UNTOUCHED = "Nothing was committed or pushed."

/** A merge, rebase, cherry-pick or revert under way: a commit now would be part of it. */
async function unfinished(ctx: Ctx, cwd: string): Promise<string | null> {
  for (const [mark, what] of [
    ["MERGE_HEAD", "merge"],
    ["CHERRY_PICK_HEAD", "cherry-pick"],
    ["REVERT_HEAD", "revert"],
    ["rebase-merge", "rebase"],
    ["rebase-apply", "rebase"],
  ] as const)
    if (await ctx.fs.exists(await gitPath(ctx, cwd, mark))) return what
  return null
}

/** Why the change itself cannot be committed as it stands, or null. */
export async function changeProblem(
  ctx: Ctx,
  cwd: string,
  input: CommitInput,
): Promise<Stopped | null> {
  if (input.message.trim() === "") return stop("The commit needs a message", UNTOUCHED)
  if (Object.values(input.open).includes(""))
    return stop(
      "The change holds a folder Git cannot commit as a file. Commit it in Git",
      UNTOUCHED,
    )
  const busy = await unfinished(ctx, cwd)
  if (busy !== null)
    return stop(`A ${busy} is under way in this checkout. Finish it in Git first`, UNTOUCHED)
  const changed = await changedSince(ctx, cwd, input.open)
  if (changed.length === 0) return null
  return stop(
    `${names(changed)} changed after you approved ${changed.length === 1 ? "it" : "them"}`,
    `${UNTOUCHED} Look at the change and approve it first.`,
    { review: true },
  )
}

/** Why the checkout is not where the person approved the change and saw it last, or null. */
export async function checkoutProblem(
  ctx: Ctx,
  cwd: string,
  input: CommitInput,
): Promise<Stopped | null> {
  const head = await headSha(ctx, cwd)
  if (head === null) return stop("Git could not read the checkout's commit", UNTOUCHED)
  if (head !== input.head)
    return stop(
      "The checkout moved to another commit after you approved",
      `${UNTOUCHED} Look at the new commits first.`,
      { review: true },
    )
  const from = await currentBranch(ctx, cwd)
  if (from === input.on) return null
  return stop(
    `The checkout went to ${from ?? "no branch"} after this sheet was opened`,
    `${UNTOUCHED} Look at the branch again.`,
    { review: true },
  )
}
