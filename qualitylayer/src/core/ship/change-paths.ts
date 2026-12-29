// What `git status` calls changed in the checkout, and the paths a change is asked about: the task
// documents are never part of it. Asked fresh each time, unless a caller takes a kept answer.

import type { Ctx } from "../../ctx.ts"

/** Everything of the checkout but the task documents. */
export const SOURCE = [".", ":(exclude)docs/plans/**"]

export const literal = (paths: string[]) => paths.map((path) => `:(literal)${path}`)

/** The NUL-separated rows git prints for `args`; null when it fails. */
export async function gitRows(
  ctx: Ctx,
  cwd: string,
  args: string[],
  { fresh = true } = {},
): Promise<string[] | null> {
  const run = await ctx.git.run(cwd, args, fresh ? { fresh } : undefined)
  return run.code === 0 ? run.stdout.split("\0").filter(Boolean) : null
}

/** The paths `git status` calls changed or new, both sides of a rename; the task documents left out. */
export async function dirtyPaths(
  ctx: Ctx,
  cwd: string,
  among = SOURCE,
  options: { fresh?: boolean } = {},
): Promise<string[]> {
  const status = ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ...among]
  const rows = await gitRows(ctx, cwd, status, options)
  const paths: string[] = []
  for (let i = 0; i < (rows?.length ?? 0); i++) {
    const row = rows?.[i] ?? ""
    paths.push(row.slice(3))
    if (/^(?:[RC]|.[RC])/.test(row)) paths.push(rows?.[++i] ?? "")
  }
  return paths.filter(Boolean)
}
