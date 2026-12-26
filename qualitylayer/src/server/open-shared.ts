// Open shared: what a link or a file holds, what of it is here already, and what it becomes.

import { artifactMeta } from "../core/artifact/format.ts"
import type { ArtifactHome } from "../core/artifact/store.ts"
import type { Answers } from "../core/config-values.ts"
import type { RepoRef } from "../core/paths.ts"
import type { Bundle } from "../core/share/bundle.ts"
import { readBundle } from "../core/share/bundle-read.ts"
import { contentsOf, type SharedArtifact } from "../core/share/gather.ts"
import { SHARE_TITLE_MAX } from "../core/share/limits.ts"
import { firstVersion } from "../core/share/lineage.ts"
import { type OpenedPage, openAsNew, openedPage, plainPage } from "../core/share/open-artifact.ts"
import { openAsPlan, openOverPlan } from "../core/share/open-plan.ts"
import { openOver } from "../core/share/open-version.ts"
import { saveReceived } from "../core/share/received.ts"
import { isLibraryPage, saveSharedPage, sharedPage } from "../core/share/records.ts"
import { shareRefused } from "../core/share/refusal.ts"
import type { OpenedShare, ShareOver, SharePreview } from "../core/share/types.ts"
import { oneLine } from "../core/share/words.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { locate } from "./api-locate.ts"
import { findProject, projectHomes } from "./artifacts-list.ts"
import { currentVersion, type ShareTarget } from "./share-page.ts"
import { targetOfFile } from "./share-target.ts"
import { knownCopies, taskIdOf } from "./shared-copies.ts"

/** A page as it was read: checked, nothing written. */
export type ReadShare = { page: string; bundle: Bundle | null; bytes: number }

export async function readShared(html: string): Promise<Result<ReadShare>> {
  const read = await readBundle(html)
  return read.ok ? ok({ ...read.data, bytes: Buffer.byteLength(html) }) : read
}

const titleOf = ({ page, bundle }: ReadShare): string =>
  bundle?.title ?? (oneLine(artifactMeta(page, "").title, SHARE_TITLE_MAX) || "Shared page")

/** The pages a reader of the bundle finds, by title; a folder's other pages by file name. */
const pageNames = (bundle: Bundle): string[] =>
  bundle.shape === "folder"
    ? bundle.files.map(({ path }) => path).filter((path) => /^[^/]+\.html$/.test(path))
    : [bundle.title]

export async function previewShared(
  ctx: Ctx,
  read: ReadShare,
): Promise<Omit<SharePreview, "ticket">> {
  const { bundle, bytes } = read
  const title = titleOf(read)
  const empty = { files: [], canvases: [], designs: [], comments: [] }
  return {
    kind: bundle?.kind ?? "page",
    ...(bundle?.kind === "plan" && bundle.type ? { type: bundle.type } : {}),
    title,
    purpose: bundle?.purpose ?? "",
    round: bundle?.lineage.round ?? null,
    sharedAt: bundle?.sharedAt || null,
    bytes,
    contents: contentsOf(bundle ?? empty, bundle ? pageNames(bundle) : [title]),
    omitted: bundle?.omitted ?? [],
    comments: bundle?.comments ?? [],
    ways: bundle?.kind === "plan" ? ["plan", "page"] : ["page"],
    known: await knownCopies(ctx, bundle),
  }
}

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

export type OpenPlace = {
  repo: RepoRef
  home: Extract<ArtifactHome, { scope: "project" }>
}

/** The folder of a project of this computer. */
export async function placeIn(ctx: Ctx, projectId: string): Promise<Result<OpenPlace>> {
  const project = await findProject(ctx, projectId)
  if (!project.ok) return project
  const home = (await projectHomes(ctx, project.data)).find((each) => each.scope === "project")
  const commonDir = home?.scope === "project" ? await ctx.git.commonDir(home.root) : null
  if (home?.scope !== "project" || commonDir === null)
    return err({ code: "bad_args", message: "The project's folder is not on this computer." })
  return ok({ home, repo: { root: home.root, id: project.data.id, commonDir } })
}

const onlyPlans = (): Result<never> =>
  err({ code: "bad_args", message: "Only a shared Plan starts a task. Open this as a page." })

async function openPlan(
  ctx: Ctx,
  { repo }: OpenPlace,
  bundle: Bundle,
  asked: { over?: ShareOver; answers?: Answers },
): Promise<Result<OpenedShare>> {
  const { over, answers } = asked
  let opened: Result<Task>
  if (over && "plan" in over) {
    const found = await locate(ctx, over.plan)
    if (!found.ok) return found
    if (found.data.task.repoId !== repo.id) return elsewhere()
    opened = await openOverPlan(ctx, repo, found.data.task, bundle)
  } else opened = await openAsPlan(ctx, repo, bundle, answers ? { answers } : {})
  if (!opened.ok) return opened
  const task = opened.data
  return ok({
    kind: "task",
    project: task.repoId,
    task: taskIdOf(task),
    title: task.title,
    replaced: over !== undefined,
  })
}

async function openPage(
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

const elsewhere = () =>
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

/** The new version over the copy it is a version of. */
async function openPageOver(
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
      { repoId: repo.id, page: here.replace(/[^:/]+$/, earlier.name) },
      { title: earlier.title, received: before.received },
    )
  return ok({
    ...{ kind: "artifact", project: repo.id, ...opened.data, title: page.title, replaced: true },
    ...(task ? { task } : {}),
  })
}

/** Writes what was read, once the person said as what and where. */
export async function openShared(
  ctx: Ctx,
  place: OpenPlace,
  read: ReadShare,
  asked: { as: "plan" | "page"; over?: ShareOver; answers?: Answers },
): Promise<Result<OpenedShare>> {
  const { bundle, page: html } = read
  if (asked.as === "plan")
    return bundle?.kind === "plan" ? openPlan(ctx, place, bundle, asked) : onlyPlans()
  const page = bundle ? openedPage(bundle, html) : plainPage(html, titleOf(read))
  if (!page.ok) return page
  const { over } = asked
  if (over === undefined || bundle === null) return openPage(ctx, place, page.data, bundle)
  if ("plan" in over) return onlyPlans()
  return openPageOver(ctx, place, page.data, { bundle, over })
}
