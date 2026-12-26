// One click's commit under way (commit-approved.ts), and the way back from it: the branch it made, what
// a hook did to the approved files, and what the person is told of the state everything is in.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { workFileState } from "../git/worktree-status.ts"
import { dirtyPaths } from "./change-paths.ts"
import { gitPath, settleIndex } from "./commit-index.ts"
import { names, type Stopped, stop } from "./commit-stopped.ts"
import { type Contents, missingIn } from "./file-contents.ts"
import { personGit } from "./person-git.ts"
import type { SavedFiles } from "./saved-files.ts"

export type CommitInput = {
  /** The commit the person approved on: the only one the new commit may stand on. */
  head: string
  open: Contents
  message: string
  /** The branch the person saw the checkout on, null for none: a commit goes to no other. */
  on: string | null
  /** The branch to create first, when the checkout stands on the base or on none. */
  newBranch: string | null
}

const RESTORED = "Nothing was committed or pushed. The files and the index are as they were."

/** Everything changed in the checkout with what it holds, to tell what a hook did to it. */
export async function snapshot(ctx: Ctx, cwd: string): Promise<Map<string, string>> {
  const seen = new Map<string, string>()
  for (const path of await dirtyPaths(ctx, cwd)) seen.set(path, await workFileState(cwd, path))
  return seen
}

function touched(before: Map<string, string>, after: Map<string, string>, open: string[]) {
  const own = new Set(open)
  const changed = [...after].filter(([path, state]) => before.get(path) !== state)
  return changed.map(([path]) => path).filter((path) => !own.has(path))
}

export type Attempt = {
  ctx: Ctx
  cwd: string
  input: CommitInput
  /** The branch before the click, and the commit it was at. */
  from: string | null
  head: string
  files: SavedFiles
  before: Map<string, string>
}

/** Put the approved files back, and say where the version is that stood there meanwhile. */
async function putBack({ ctx, cwd, files }: Attempt): Promise<string> {
  const folder = await gitPath(ctx, cwd, join("qualitylayer-replaced", String(ctx.clock.now())))
  const replaced = await files.restore(folder)
  return replaced.length === 0
    ? ""
    : ` ${names(replaced)} changed during the commit: that version is kept in ${folder}.`
}

/** Undo what this click did: the branch it made and what a hook did to the approved files. */
export async function goBack(at: Attempt): Promise<string> {
  const { ctx, cwd, input, from, head } = at
  const kept = await putBack(at)
  const other = touched(at.before, await snapshot(ctx, cwd), Object.keys(input.open))
  const also = `${kept}${
    other.length > 0 ? ` A hook also changed ${names(other)}: that is still in the checkout.` : ""
  }`
  if (input.newBranch === null) return `${RESTORED}${also}`
  const back = await personGit(
    ctx,
    cwd,
    from === null ? ["switch", "--quiet", "--detach", head] : ["switch", "--quiet", from],
  )
  if (back.code !== 0)
    return `Nothing was committed or pushed. The checkout is on the new branch ${input.newBranch}, with your files as they were.${also}`
  await personGit(ctx, cwd, ["branch", "-D", input.newBranch])
  return `${RESTORED}${also}`
}

/** The commit holds something else than was approved: a hook staged its own changes. */
export async function undoRewritten(at: Attempt, made: string, files: string[]): Promise<Stopped> {
  const { ctx, cwd, head } = at
  await personGit(ctx, cwd, [
    "update-ref",
    "-m",
    "QualityLayer: hook changed the commit",
    "HEAD",
    head,
    made,
  ])
  const state = await goBack(at)
  return stop(
    `A hook changed ${names(files)}, so the commit would not have been what you approved`,
    `${state} Ask your agent to apply what the hook wants, then approve that change.`,
  )
}

/**
 * Another commit was made here during the click, by a hook or by someone else. Which one is ours cannot
 * be told for certain, so the branch stays as it is and the person looks at it.
 */
export async function overtaken(at: Attempt, made: string) {
  const { ctx, cwd, input } = at
  const kept = await putBack(at)
  if ((await missingIn(ctx, cwd, made, input.open))?.length === 0)
    await settleIndex(ctx, cwd, { head: at.head, made }, input.open)
  const branch = input.newBranch === null ? "" : ` The checkout is on ${input.newBranch}.`
  return stop(
    "Another commit was made here while yours was being made",
    `Nothing was pushed.${branch}${kept} Look at the new commits first.`,
    { review: true },
  )
}
