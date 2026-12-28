// A shared page as an artifact here: one of its own, or the new version of the copy it is a version of.

import type { RepoRef } from "../core/paths.ts"
import { arriving } from "../core/share/arrival.ts"
import type { Bundle } from "../core/share/bundle.ts"
import { vetReceived } from "../core/share/disarm.ts"
import { onForeignPage } from "../core/share/foreign.ts"
import type { SharedArtifact } from "../core/share/gather.ts"
import { firstVersion } from "../core/share/lineage.ts"
import { type OpenedPage, openAsNew } from "../core/share/open-artifact.ts"
import { isTestFolder, openOver } from "../core/share/open-version.ts"
import { saveReceived } from "../core/share/received.ts"
import {
  isLibraryPage,
  type SharedPage,
  saveSharedPage,
  sharedPage,
} from "../core/share/records.ts"
import { shareRefused } from "../core/share/refusal.ts"
import { designRemark, NOT_LISTED } from "../core/share/returned.ts"
import { moveTaskDesign } from "../core/share/task-design.ts"
import type { OpenedShare } from "../core/share/types.ts"
import { approvedByPerson } from "../core/task/adoption.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { saveDesignReturned } from "./api-comments-stop.ts"
import { locate } from "./api-locate.ts"
import { isSharedDesign, type OpenPlace } from "./open-shared.ts"
import { changedSince } from "./returned-page.ts"
import { currentVersion, type ShareTarget } from "./share-page.ts"
import { targetOfFile } from "./share-target.ts"

type Came = {
  title: string
  bundle: Bundle | null
  before?: Pick<NonNullable<SharedPage["received"]>, "renamed" | "unsure" | "beside">
}

/**
 * Remembers which version stands here, so the next one is recognised and a share of it goes on. A page
 * without QualityLayer's data starts a history of its own; it is someone else's all the same.
 */
export async function rememberOpened(
  ctx: Ctx,
  target: ShareTarget,
  /** `before`: what the version before came with. What was found in its folder still holds for this one. */
  { title, bundle, before = {} }: Came,
): Promise<void> {
  const version = await currentVersion(ctx, target)
  const content = version.ok ? version.data.content : ""
  const at = ctx.clock.now()
  await saveSharedPage(ctx, target.repoId, {
    page: target.page,
    ...{ title, at, content },
    lineage: bundle?.lineage ?? firstVersion(content),
    // Only what a page is made of was written, so its folder needs no look later on.
    received: {
      at,
      comments: bundle?.comments ?? [],
      vetted: true,
      ...(before.renamed ? { renamed: before.renamed } : {}),
      ...(before.unsure ? { unsure: before.unsure } : {}),
      ...(before.beside ? { beside: before.beside } : {}),
    },
  })
}

export async function openPage(
  ctx: Ctx,
  { repo, home }: OpenPlace,
  page: OpenedPage,
  bundle: Bundle | null,
): Promise<Result<OpenedShare>> {
  const at = { home, repoId: repo.id, id: repo.id }
  const opened = await openAsNew(ctx, at, { page, lineage: bundle?.lineage })
  if (!opened.ok) return opened
  const { name, file } = opened.data
  const target = await targetOfFile(ctx, "project", repo.id, file)
  if (target.ok) await rememberOpened(ctx, target.data, { title: page.title, bundle })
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

/** The page of a single-page artifact as it is now; a folder of pages is read by its agent. */
const pageNow = async (ctx: Ctx, { entry }: SharedArtifact): Promise<string | null> =>
  entry.folder ? null : ctx.fs.readFile(entry.path)

/** The task's agent hears that its design changed. Someone else's words never skip the person's approval. */
async function tellTask(
  ctx: Ctx,
  id: string,
  file: string,
  { bundle, changedHere, pages, beside }: Told,
): Promise<void> {
  const found = await locate(ctx, id)
  if (!found.ok) return
  const task = await approvedByPerson(ctx, found.data.task)
  const said = await onForeignPage("changes", pages, bundle.comments)
  const words = said.ok ? said.data : NOT_LISTED
  await saveDesignReturned(ctx, task, file, {
    remark: designRemark(bundle.lineage.round, { changedHere, beside }),
    ...(words === "" ? {} : { from_someone_else: words }),
  })
}
/** The page a task builds from stays the one its Plan and its agent are led to. */
async function moveDesign(
  ctx: Ctx,
  id: string,
  before: string,
  { file, title, bundle }: { file: string; title: string; bundle: Bundle },
): Promise<void> {
  const found = await locate(ctx, id)
  if (!found.ok) return
  const design = isSharedDesign(bundle) ? { design: true as const } : {}
  await moveTaskDesign(ctx, found.data.task, before, { file, title, kind: bundle.kind, ...design })
}
type Told = {
  bundle: Bundle
  changedHere: boolean
  /** The folder the version before stayed in. */
  beside: string | undefined
  pages: { before: string; after: string } | null
}

type Over = { artifact: string; task?: string }
type Copy = ShareTarget & { artifact: SharedArtifact }
type Put = Pick<OpenedArtifact, "name" | "file" | "earlier" | "beside">
type OpenedArtifact = Extract<OpenedShare, { kind: "artifact" }>

/** The new version takes the place of the copy; what was there stays as its earlier version. */
async function putOver(
  ctx: Ctx,
  { repoId, page: here, artifact }: Copy,
  page: OpenedPage,
  { bundle, theirs }: { bundle: Bundle; theirs: SharedPage["received"] },
): Promise<Result<Put>> {
  const kept = (name: string) => ({ repoId, page: besidePage(here, name) })
  const { title, comments } = { title: page.title, comments: bundle.comments }
  const opened = await arriving(ctx, { repoId, page: here }, { title, comments }, () =>
    openOver(ctx, artifact, page, async (name, title) => {
      // What was here came from someone else too, so its copy is marked before it is made.
      if (theirs)
        await saveReceived(ctx, kept(name), { title, received: { ...theirs, opening: true } })
    }),
  )
  const earlier = opened.ok ? opened.data.earlier : undefined
  if (earlier && theirs)
    await saveReceived(ctx, kept(earlier.name), { title: earlier.title, received: theirs })
  return opened
}

/** The new version in a folder of its own; the copy it is a version of stays as it is. */
async function putBeside(
  ctx: Ctx,
  { repoId, artifact: { home, entry } }: Copy,
  page: OpenedPage,
  { bundle: { lineage }, id }: { bundle: Bundle; id: string },
): Promise<Result<Put>> {
  const opened = await openAsNew(ctx, { home, repoId, id }, { page, lineage })
  return opened.ok ? ok({ ...opened.data, beside: { name: entry.name, file: entry.file } }) : opened
}

/** The new version of a copy that is here already, over it or beside it. */
export async function openPageOver(
  ctx: Ctx,
  { repo }: OpenPlace,
  page: OpenedPage,
  { bundle, over }: { bundle: Bundle; over: Over },
): Promise<Result<OpenedShare>> {
  const found = await copyToReplace(ctx, repo, over, bundle)
  if (!found.ok) return found
  const { artifact, page: here } = found.data
  const { task } = over
  const id = task ?? repo.id
  const before = await vetReceived(ctx, { repoId: repo.id, page: here })
  const changedHere = before !== undefined && (await changedSince(ctx, found.data, before))
  const was = await pageNow(ctx, artifact)
  const theirs = before?.received
  const put = isTestFolder(artifact)
    ? await putBeside(ctx, found.data, page, { bundle, id })
    : await putOver(ctx, found.data, page, { bundle, theirs })
  if (!put.ok) return put
  const { file, beside } = put.data
  if (task) await moveDesign(ctx, task, artifact.entry.file, { file, title: page.title, bundle })
  // Its first page can have another name now, so the copy is looked up again.
  const target = await targetOfFile(ctx, task ? "task" : "project", id, file)
  if (!target.ok) return target
  await rememberOpened(ctx, target.data, {
    ...{ title: page.title, bundle },
    before: beside ? { beside: beside.name } : (theirs ?? {}),
  })
  if (task) {
    const now = target.data
    const is = "artifact" in now ? await pageNow(ctx, now.artifact) : null
    const pages = was !== null && is !== null ? { before: was, after: is } : null
    await tellTask(ctx, task, file, { bundle, changedHere, pages, beside: beside?.name })
  }
  return ok({
    ...{ kind: "artifact", project: repo.id, ...put.data, title: page.title },
    replaced: beside === undefined,
    ...(task ? { task } : {}),
  })
}
