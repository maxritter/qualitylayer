// Where a part of a large change builds: in which repository, and the copy of it the part gets for itself,
// so parts that wait for nothing of each other run side by side.

import { createHash } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import type { Project } from "../../server/api-types.ts"
import { listProjects } from "../../server/project-registry.ts"
import { currentBranch } from "../git/repo.ts"
import { mainCheckout, type RepoRef, resolveRepo } from "../paths.ts"
import { nativeWorktree } from "../run/worktree.ts"
import type { BoardCard } from "./types.ts"

const at = (ctx: Ctx, root: string): Ctx => ({
  ...ctx,
  env: { cwd: () => root, get: (key) => ctx.env.get(key) },
})

async function repoAt(ctx: Ctx, root: string): Promise<RepoRef> {
  const found = await resolveRepo(at(ctx, root))
  if (!found.ok) throw Error(found.error.message)
  return found.data
}

/** The first checkout of a repository that is there and is its own: the main one before its worktrees. */
export async function checkoutOf(ctx: Ctx, { id, paths, commonDir }: Project) {
  for (const root of new Set([mainCheckout(commonDir ?? null), ...paths])) {
    const found = root === null ? null : await repoAt(ctx, root).catch(() => null)
    if (found?.id === id) return found
  }
  return null
}

/** The repository a part names, by its id or name from `projects list`; else the Board's own. */
export async function repositoryOf(
  ctx: Ctx,
  repo: RepoRef,
  card: Pick<BoardCard, "id" | "repository">,
): Promise<RepoRef> {
  const { repository: named } = card
  if (named === undefined || named === repo.id) return repo
  const found = (await listProjects(ctx)).filter(({ id, name }) => [id, name].includes(named))
  const [only] = found
  const place = only && found.length === 1 ? await checkoutOf(ctx, only) : null
  if (place === null)
    throw Error(
      `${card.id} builds in ${named}, which ${found.length > 1 ? "is the name of several repositories here" : "is no repository QualityLayer knows here"}. \`qualitylayer projects list\` has their ids; \`projects add <folder>\` adds one.`,
    )
  return place
}

/** The name a part's copy is kept under in `runs/`, where its setup writes its log. */
export const copyRun = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 24)

/** A worktree and branch of the part's own. */
export async function openCopy(
  ctx: Ctx,
  { place, commit }: { place: RepoRef; commit: string },
  { key, title }: { key: string; title: string },
): Promise<RepoRef> {
  const made = await nativeWorktree(ctx, place.root, copyRun(key), title, { baseRef: commit })
  return repoAt(ctx, made.cwd)
}

/** A copy whose task could not be made holds nothing: a retry makes its own. */
export async function dropCopy(ctx: Ctx, place: RepoRef, { root }: RepoRef): Promise<void> {
  const branch = await currentBranch(ctx, root)
  await ctx.git.run(place.root, ["worktree", "remove", "--force", "--", root])
  if (branch !== null) await ctx.git.run(place.root, ["branch", "-D", "--", branch])
}
