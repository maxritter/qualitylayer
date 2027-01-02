// Until version 18: where the pages are whose versions 16.3 and earlier kept under one name.

import { dirname } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { worktrees } from "../git/repo.ts"
import { deletedDrafts } from "./deleted-drafts.ts"
import { folderArtifactOf } from "./format.ts"
import { type ArtifactHome, artifactPath } from "./store.ts"

/** A draft in Recently deleted, and when it went there. */
export type Receipt = { home: ArtifactHome; id: string; file: string; at: number }

/** A project's drafts are each checkout's own, and earlier releases kept them under one name. */
export const homesOf = async (ctx: Ctx, home: ArtifactHome): Promise<ArtifactHome[]> => {
  if (home.scope === "task") return [home]
  const roots = (await worktrees(ctx, home.root)).map(({ path }) => path)
  const { repoId } = home
  return (roots.length > 0 ? roots : [home.root]).map((root) => ({
    ...{ scope: "project", root, repoId },
  }))
}

export async function receiptsOf(ctx: Ctx, homes: ArtifactHome[]) {
  const all: Receipt[] = []
  for (const home of homes)
    for (const { managerRevision: id, file, deletedAt: at } of await deletedDrafts(ctx, home))
      all.push({ home, id, file, at })
  return all.sort((a, b) => a.at - b.at)
}

const isOf = (file: string, draft: string) =>
  folderArtifactOf(draft) ? file.startsWith(`${dirname(draft)}/`) : file === draft

export async function holdersOf(ctx: Ctx, homes: ArtifactHome[], file: string) {
  const found: { home: ArtifactHome; path: string }[] = []
  for (const home of homes) {
    const path = artifactPath(home, file)
    if (path && (await ctx.fs.exists(path))) found.push({ home, path })
  }
  return found
}

/** The deleted draft an old text belongs to, where no other checkout has a page of that name. */
export const receiptOf = (
  receipts: readonly Receipt[],
  holders: readonly { home: ArtifactHome }[],
  { file, at }: { file: string; at: number },
) =>
  receipts.find(
    (each) =>
      isOf(file, each.file) && at <= each.at && holders.every((has) => has.home === each.home),
  )
