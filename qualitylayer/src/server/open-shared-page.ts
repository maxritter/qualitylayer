// A shared page as an artifact here: one of its own, or the new version of the copy it is a version of.

import type { RepoRef } from "../core/paths.ts"
import type { Bundle } from "../core/share/bundle.ts"
import type { SharedArtifact } from "../core/share/gather.ts"
import { firstVersion } from "../core/share/lineage.ts"
import { type OpenedPage, openAsNew } from "../core/share/open-artifact.ts"
import { openOver } from "../core/share/open-version.ts"
import { saveReceived } from "../core/share/received.ts"
import { isLibraryPage, saveSharedPage, sharedPage } from "../core/share/records.ts"
import { shareRefused } from "../core/share/refusal.ts"
import type { OpenedShare } from "../core/share/types.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import type { OpenPlace } from "./open-shared.ts"
import { currentVersion, type ShareTarget } from "./share-page.ts"
import { targetOfFile } from "./share-target.ts"

/**
 * Remembers which version stands here, so the next one is recognised and a share of it goes on. A page
 * without QualityLayer's data starts a history of its own; it is someone else's all the same.
 */
async function rememberOpened(
  ctx: Ctx,
  target: ShareTarget,
  title: string,
  bundle: Bundle | null,
): Promise<void> {
  const version = await currentVersion(ctx, target)
  const content = version.ok ? version.data.content : ""
  const at = ctx.clock.now()
  const { link, linked } = (await sharedPage(ctx, target.repoId, target.page)) ?? {}
  await saveSharedPage(ctx, target.repoId, {
    page: target.page,
    ...{ title, at, content },
    lineage: bundle?.lineage ?? firstVersion(content),
    ...(link ? { link } : {}),
    ...(linked ? { linked } : {}),
    received: { at, comments: bundle?.comments ?? [] },
  })
}

export async function openPage(
  ctx: Ctx,
  { repo, home }: OpenPlace,
  page: OpenedPage,
  bundle: Bundle | null,
): Promise<Result<OpenedShare>> {
  const opened = await openAsNew(ctx, home, page)
  if (!opened.ok) return opened
  const { name, file } = opened.data
  const target = await targetOfFile(ctx, "project", repo.id, file)
  if (target.ok) await rememberOpened(ctx, target.data, page.title, bundle)
  return ok({
    ...{ kind: "artifact", project: repo.id, name, file, title: page.title, replaced: false },
  })
}

export const elsewhere = () =>
  shareRefused(
    "refused",
    "The page here is not an earlier version of this one. Open it as a separate copy instead.",
  )

/** The copy a version may be put over: this project's, no page of the Library, and the same page. */
async function copyToReplace(
  ctx: Ctx,
  repo: RepoRef,
  { artifact, task }: { artifact: string; task?: string },
  { lineage }: Bundle,
): Promise<Result<ShareTarget & { artifact: SharedArtifact }>> {
  const target = await targetOfFile(ctx, task ? "task" : "project", task ?? repo.id, artifact)
  if (!target.ok) return target
  const { data } = target
  if (!("artifact" in data))
    return err({ code: "bad_args", message: "A task's own page is drawn there, not opened over." })
  if (data.repoId !== repo.id || isLibraryPage(data.page)) return elsewhere()
  const here = await sharedPage(ctx, repo.id, data.page)
  return here?.lineage.id === lineage.id ? ok(data) : elsewhere()
}

/** The record name of an artifact that stands beside `page`. */
const besidePage = (page: string, name: string): string =>
  page.slice(0, Math.max(page.lastIndexOf(":"), page.lastIndexOf("/")) + 1) + name

/** The new version over the copy it is a version of. */
export async function openPageOver(
  ctx: Ctx,
  { repo }: OpenPlace,
  page: OpenedPage,
  { bundle, over }: { bundle: Bundle; over: { artifact: string; task?: string } },
): Promise<Result<OpenedShare>> {
  const found = await copyToReplace(ctx, repo, over, bundle)
  if (!found.ok) return found
  const { artifact, page: here } = found.data
  const before = await sharedPage(ctx, repo.id, here)
  const opened = await openOver(ctx, artifact, page)
  if (!opened.ok) return opened
  const { file, earlier } = opened.data
  const { task } = over
  // Its first page can have another name now, so the copy is looked up again.
  const target = await targetOfFile(ctx, task ? "task" : "project", task ?? repo.id, file)
  if (!target.ok) return target
  await rememberOpened(ctx, target.data, page.title, bundle)
  if (earlier && before?.received)
    await saveReceived(
      ctx,
      { repoId: repo.id, page: besidePage(here, earlier.name) },
      { title: earlier.title, received: before.received },
    )
  return ok({
    ...{ kind: "artifact", project: repo.id, ...opened.data, title: page.title, replaced: true },
    ...(task ? { task } : {}),
  })
}
