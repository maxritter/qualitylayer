// Where a branch began: on the repository's main line, or on another pull request's branch.

import type { Ctx } from "../../ctx.ts"
import { isAncestor, MAIN_LINES, mainLine, out } from "./base.ts"

/**
 * The branch git says `own` was created from: a stacked branch stands on another pull request's. One
 * that goes on with that same pull request (its commits are pushed there) stands on the main line.
 */
async function createdFrom(ctx: Ctx, cwd: string, own: string | null): Promise<string | null> {
  if (own === null) return null
  const log = await out(ctx, cwd, ["reflog", "show", "--format=%H %gs", `refs/heads/${own}`])
  const [, began, from] =
    /^(\S+) branch: Created from (.+)$/.exec(log?.split("\n").at(-1) ?? "") ?? []
  if (began === undefined || from === undefined) return null
  const goesOn =
    (await out(ctx, cwd, ["rev-parse", "HEAD"])) !== began &&
    (await isAncestor(ctx, cwd, "HEAD", from))
  return goesOn ? null : from.replace(/^refs\/(heads|remotes)\//, "").replace(/^origin\//, "")
}

/**
 * Where a checkout's own branch left the branch it goes into, for a build that is under way there: of
 * the main lines, the branch it was created from and `also`, the one that shares the newest commit
 * with HEAD.
 */
export async function branchPoint(
  ctx: Ctx,
  cwd: string,
  own: string | null,
  also?: string,
): Promise<{ base: string; base_ref: string } | null> {
  const names = [
    await mainLine(ctx, cwd),
    also ?? null,
    ...MAIN_LINES,
    await createdFrom(ctx, cwd, own),
  ]
  const points: { base: string; base_ref: string }[] = []
  for (const name of new Set(names))
    for (const ref of [`refs/heads/${name}`, `refs/remotes/origin/${name}`]) {
      const base = name === own ? null : await out(ctx, cwd, ["merge-base", "HEAD", ref])
      const newest = points.at(-1)?.base
      if (name === null || base === null || base === newest) continue
      if (newest === undefined || (await isAncestor(ctx, cwd, newest, base)))
        points.push({ base, base_ref: name })
    }
  return points.at(-1) ?? null
}
