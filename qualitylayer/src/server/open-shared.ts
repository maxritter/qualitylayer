// Open shared: what a link or a file holds, what of it is here already, and what it becomes.

import { artifactMeta } from "../core/artifact/format.ts"
import type { ArtifactHome } from "../core/artifact/store.ts"
import type { Answers } from "../core/config-values.ts"
import type { RepoRef } from "../core/paths.ts"
import type { Bundle } from "../core/share/bundle.ts"
import { readForeign } from "../core/share/foreign.ts"
import { contentsOf } from "../core/share/gather.ts"
import { SHARE_TITLE_MAX } from "../core/share/limits.ts"
import { type OpenedPage, openedPage, plainPage } from "../core/share/open-artifact.ts"
import { openAsPlan, openOverPlan } from "../core/share/open-plan.ts"
import type { OpenedShare, ShareOver, SharePreview } from "../core/share/types.ts"
import { oneLine } from "../core/share/words.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { locate } from "./api-locate.ts"
import { findProject, projectHomes } from "./artifacts-list.ts"
import { elsewhere, openPage, openPageOver } from "./open-shared-page.ts"
import { openReturned } from "./returned-page.ts"
import { knownCopies, taskIdOf } from "./shared-copies.ts"

/** A page as it was read: checked, nothing written. */
export type ReadShare = { page: string; bundle: Bundle | null; bytes: number }

export async function readShared(html: string): Promise<Result<ReadShare>> {
  const read = await readForeign(html)
  return read.ok ? ok({ ...read.data, bytes: Buffer.byteLength(html) }) : read
}

export const titleOf = ({ page, bundle }: ReadShare): string =>
  bundle?.title ?? (oneLine(artifactMeta(page, "").title, SHARE_TITLE_MAX) || "Shared page")

/** A design to build: made as one with screens, or a page with variations beside it. */
export const isSharedDesign = (bundle: Bundle): boolean =>
  bundle.kind === "artifact" && (bundle.shape === "design" || contentsOf(bundle, []).variations > 0)

/** What of a page that was read becomes an artifact. */
export const pageOfShare = (read: ReadShare): Result<OpenedPage> =>
  read.bundle ? openedPage(read.bundle, read.page) : plainPage(read.page, titleOf(read))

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
    ...(bundle && isSharedDesign(bundle) ? { design: true } : {}),
    ways: bundle?.kind === "plan" ? ["plan", "page"] : ["page"],
    known: await knownCopies(ctx, bundle),
  }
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

/** Writes what was read, once the person said as what and where. */
export async function openShared(
  ctx: Ctx,
  place: OpenPlace,
  read: ReadShare,
  asked: { as: "plan" | "page"; over?: ShareOver; answers?: Answers },
): Promise<Result<OpenedShare>> {
  const { bundle } = read
  if (bundle && asked.over && "page" in asked.over)
    return openReturned(ctx, place.repo, bundle, asked.over)
  if (asked.as === "plan")
    return bundle?.kind === "plan"
      ? openPlan(ctx, place, bundle, asked)
      : Promise.resolve(onlyPlans())
  const page = pageOfShare(read)
  return page.ok ? openAsPage(ctx, place, { page: page.data, bundle }, asked.over) : page
}

function openAsPage(
  ctx: Ctx,
  place: OpenPlace,
  { page, bundle }: { page: OpenedPage; bundle: Bundle | null },
  over: ShareOver | undefined,
): Promise<Result<OpenedShare>> {
  if (over === undefined || bundle === null) return openPage(ctx, place, page, bundle)
  return "artifact" in over
    ? openPageOver(ctx, place, page, { bundle, over })
    : Promise.resolve(onlyPlans())
}
