// Open shared: what a link or a file holds, what of it is here already, and what it becomes.

import { artifactMeta } from "../core/artifact/format.ts"
import type { ArtifactHome } from "../core/artifact/store.ts"
import type { Answers } from "../core/config-values.ts"
import type { RepoRef } from "../core/paths.ts"
import type { Bundle } from "../core/share/bundle.ts"
import { readBundle } from "../core/share/bundle-read.ts"
import { contentsOf } from "../core/share/gather.ts"
import { SHARE_TITLE_MAX } from "../core/share/limits.ts"
import { relationOf } from "../core/share/lineage.ts"
import { type OpenedPage, openAsNew, openedPage, plainPage } from "../core/share/open-artifact.ts"
import { openAsPlan, openOverPlan } from "../core/share/open-plan.ts"
import { openOver } from "../core/share/open-version.ts"
import { type SharedPage, saveSharedPage, sharedPages } from "../core/share/records.ts"
import type { KnownShare, OpenedShare, ShareOver, SharePreview } from "../core/share/types.ts"
import { oneLine } from "../core/share/words.ts"
import { readAdoption } from "../core/task/adoption.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { locate } from "./api-locate.ts"
import { listProjects } from "./api-projects.ts"
import type { Project } from "./api-types.ts"
import { findProject, projectHomes } from "./artifacts-list.ts"
import { currentVersion, holdsStill, type ShareTarget } from "./share-page.ts"
import { targetOfFile, targetOfRecord } from "./share-target.ts"

/** A page as it was read: checked, nothing written. */
export type ReadShare = { page: string; bundle: Bundle | null; bytes: number }

export async function readShared(html: string): Promise<Result<ReadShare>> {
  const read = await readBundle(html)
  return read.ok ? ok({ ...read.data, bytes: Buffer.byteLength(html) }) : read
}

const titleOf = ({ page, bundle }: ReadShare): string =>
  bundle?.title ?? (oneLine(artifactMeta(page, "").title, SHARE_TITLE_MAX) || "Shared page")

/** Whether the copy here holds more than it did when it was shared or opened. */
async function changedHere(ctx: Ctx, target: ShareTarget, { content }: SharedPage) {
  if (content === "") return false
  const now = await currentVersion(ctx, target).catch(() => null)
  return now?.ok === true && !holdsStill(now.data, content)
}

/** The place of a copy that is here; null when it is gone. */
async function placeOf(ctx: Ctx, project: Project, { page }: SharedPage) {
  const found = await targetOfRecord(ctx, project, page)
  if (found === null) return null
  const { target, task } = found
  if ("artifact" in target) {
    const file = target.artifact.entry.file
    const at = { kind: "artifact" as const, file, ...(task ? { task: idOf(task) } : {}) }
    return { target, at }
  }
  const replace =
    target.stop.kind === "plan" &&
    target.stop.task.stage === "plan" &&
    (await readAdoption(ctx, target.stop.task))?.source.kind === "shared"
  return { target, at: { kind: "task" as const, task: idOf(target.stop.task), replace } }
}

const idOf = (task: Task) => `${task.repoId}~${task.slug}`

async function knownIn(ctx: Ctx, project: Project, { lineage }: Bundle): Promise<KnownShare[]> {
  const known: KnownShare[] = []
  for (const record of await sharedPages(ctx, project.id)) {
    if (record.lineage.id !== lineage.id) continue
    const place = await placeOf(ctx, project, record)
    if (place === null) continue
    known.push({
      project: project.id,
      projectName: project.name,
      title: record.title,
      round: record.lineage.round,
      relation: relationOf(lineage, record.lineage),
      changedHere: await changedHere(ctx, place.target, record),
      ...place.at,
    })
  }
  return known
}

/** Every copy of the same page in the projects of this computer. */
export async function knownCopies(ctx: Ctx, bundle: Bundle | null): Promise<KnownShare[]> {
  if (bundle === null) return []
  const found = await Promise.all(
    (await listProjects(ctx)).map((project) => knownIn(ctx, project, bundle)),
  )
  return found.flat()
}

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

/** Remembers which version stands here, so the next one is recognised and a share of it goes on. */
async function rememberOpened(ctx: Ctx, target: ShareTarget, { title, lineage, comments }: Bundle) {
  const version = await currentVersion(ctx, target)
  const at = ctx.clock.now()
  await saveSharedPage(ctx, target.repoId, {
    page: target.page,
    title,
    at,
    lineage,
    content: version.ok ? version.data.content : "",
    received: { at, comments },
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
    opened = await openOverPlan(ctx, repo, found.data.task, bundle)
  } else opened = await openAsPlan(ctx, repo, bundle, answers ? { answers } : {})
  if (!opened.ok) return opened
  const task = opened.data
  return ok({
    kind: "task",
    project: task.repoId,
    task: idOf(task),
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
  if (bundle && target.ok) await rememberOpened(ctx, target.data, bundle)
  return ok({
    ...{ kind: "artifact", project: repo.id, name, file, title: page.title, replaced: false },
  })
}

/** The new version over the copy it is a version of. */
async function openPageOver(
  ctx: Ctx,
  { repo }: OpenPlace,
  page: OpenedPage,
  { bundle, over }: { bundle: Bundle; over: { artifact: string; task?: string } },
): Promise<Result<OpenedShare>> {
  const { artifact: file, task } = over
  const target = await targetOfFile(ctx, task ? "task" : "project", task ?? repo.id, file)
  if (!target.ok) return target
  if (!("artifact" in target.data))
    return err({ code: "bad_args", message: "A task's own page is drawn there, not opened over." })
  const opened = await openOver(ctx, target.data.artifact, page)
  if (!opened.ok) return opened
  await rememberOpened(ctx, target.data, bundle)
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
