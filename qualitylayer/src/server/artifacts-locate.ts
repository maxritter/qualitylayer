import { dirname, join } from "node:path"
import { folderArtifactOf, LASTING_ARTIFACTS, lastingDocOf } from "../core/artifact/format.ts"
import { readLasting } from "../core/artifact/lasting.ts"
import { lastingHome } from "../core/artifact/lasting-home.ts"
import { type ArtifactHome, artifactPath } from "../core/artifact/store.ts"
import { artifactAnchor, readArtifactSource, safeArtifactPath } from "../core/artifact/workspace.ts"
import { isArtifactDoc } from "../core/gate/comments.ts"
import { showStopPage } from "../core/stop/decision.ts"
import { pageForFrame } from "../core/stop/fill.ts"
import { versionMark } from "../core/stop/page-stamp.ts"
import { type KeptCopy, readPageCopy } from "../core/stop/record.ts"
import { stopOfFile } from "../core/stop/stops.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { withoutNotice } from "../workflow/notice.ts"
import { locate, type Project } from "./api.ts"
import { withBridge } from "./artifact-bridge.ts"
import { packFolderPage } from "./artifact-pack.ts"
import { findProject, projectHomes, taskHome, taskHomes } from "./artifacts-list.ts"

export type Located = { home: ArtifactHome; path: string; repoId: string; folder: string }

async function locateTaskArtifact(ctx: Ctx, id: string, file: string): Promise<Result<Located>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const candidates: { home: ArtifactHome; path: string; updated: number }[] = []
  for (const home of await taskHomes(ctx, found.data.project, found.data.task)) {
    const path = artifactPath(home, file)
    if (path === null)
      return err({ code: "bad_args", message: `"${file}" is not an artifact of this task` })
    if (await ctx.fs.exists(path))
      candidates.push({ home, path, updated: (await ctx.fs.stat?.(path))?.mtimeMs ?? 0 })
  }
  const newest = candidates.sort((a, b) => b.updated - a.updated)[0]
  if (newest === undefined) return err({ code: "no_task", message: `${file} does not exist` })
  return ok({
    home: newest.home,
    path: newest.path,
    repoId: found.data.task.repoId,
    folder: join((newest.home as { dir: string }).dir, file.split("/")[0] as string),
  })
}

async function locateLastingArtifact(
  ctx: Ctx,
  project: Project,
  lasting: { name: string; page: string },
): Promise<Result<Located>> {
  let why = `${LASTING_ARTIFACTS}/${lasting.name} does not exist`
  for (const home of await projectHomes(ctx, project)) {
    const read = await readLasting((home as { root: string }).root, lasting.name)
    if (!read.ok) {
      why = read.error.message
      continue
    }
    if (!read.data.pages.includes(lasting.page)) {
      why = `${lasting.name} has no page ${lasting.page}`
      continue
    }
    return ok({
      home: lastingHome(home as Extract<ArtifactHome, { scope: "project" }>, read.data),
      path: join(read.data.dir, lasting.page),
      repoId: project.id,
      folder: read.data.dir,
    })
  }
  return err({ code: "no_task", message: why })
}

async function locateProjectArtifact(ctx: Ctx, id: string, file: string): Promise<Result<Located>> {
  const project = await findProject(ctx, id)
  if (!project.ok) return project
  // A project's lasting artifact: its pages live where its `artifact.json` says, read through the guard.
  const lasting = lastingDocOf(file)
  if (lasting !== null) return locateLastingArtifact(ctx, project.data, lasting)
  for (const home of await projectHomes(ctx, project.data)) {
    const path = artifactPath(home, file)
    if (path === null)
      return err({ code: "bad_args", message: `"${file}" is not an artifact of this project` })
    if (await ctx.fs.exists(path)) {
      return ok({
        home,
        path,
        repoId: project.data.id,
        folder: join((home as { root: string }).root, "docs", "artifacts"),
      })
    }
  }
  return err({ code: "no_task", message: `${file} does not exist` })
}

/** Where a task's artifact or a project's artifact is on disk; refused for anything else. */
export async function locateArtifact(
  ctx: Ctx,
  scope: "task" | "project",
  id: string,
  file: string,
): Promise<Result<Located>> {
  if (!isArtifactDoc(file))
    return err({ code: "bad_args", message: `"${file}" is not an artifact` })
  return scope === "task" ? locateTaskArtifact(ctx, id, file) : locateProjectArtifact(ctx, id, file)
}

/**
 * A page of an artifact that is a folder, packed into one page: its stylesheets, scripts, fonts and
 * pictures inside it, so the frame's sandbox and policy stay as they are. The folder is walked link by
 * link first; an artifact never reads past a symbolic link.
 */
async function folderPage(
  ctx: Ctx,
  found: Located,
  page: string,
): Promise<Result<{ html: string }>> {
  const dir = dirname(found.path)
  try {
    await safeArtifactPath(ctx, artifactAnchor(found.home), dir)
  } catch (cause) {
    return err({
      code: "bad_args",
      message: cause instanceof Error ? cause.message : String(cause),
    })
  }
  const packed = await packFolderPage(dir, page)
  return packed.ok ? ok({ html: packed.data.html }) : packed
}

/**
 * The page of one of the task's stops: its recorded pictures filled in, and the version it is, which a
 * decision on it names. Null for any other artifact.
 */
async function stopPage(ctx: Ctx, id: string, file: string): Promise<string | null> {
  const located = await locate(ctx, id)
  if (!located.ok) return null
  const { task } = located.data
  const stop = await stopOfFile(ctx, task, file)
  const shown = stop === null ? null : await showStopPage(ctx, task, stop)
  if (stop === null || shown?.page.file !== file) return null
  const html = await pageForFrame(ctx, task, stop, shown.html)
  return `${withBridge(html)}${versionMark(shown.page.digest)}`
}

/** One artifact's page for the App's frame: the policy first, the bridge last. Never served as a page. */
export async function artifactPage(
  ctx: Ctx,
  scope: "task" | "project",
  id: string,
  file: string,
): Promise<Result<{ html: string }>> {
  const found = await locateArtifact(ctx, scope, id, file)
  if (!found.ok) return found
  const own = scope === "task" ? await stopPage(ctx, id, file) : null
  if (own !== null) return ok({ html: own })
  const page = await wholePage(ctx, found.data, file)
  return page.ok ? ok({ html: withBridge(page.data.html) }) : page
}

async function wholePage(
  ctx: Ctx,
  found: Located,
  file: string,
): Promise<Result<{ html: string }>> {
  const named = folderArtifactOf(file)
  if (named !== null) return folderPage(ctx, found, named.page)
  const read = await readArtifactSource(ctx, found.home, file)
  // Only the known agent instruction preamble is removed; artifact copy stays intact.
  return read.ok ? ok({ html: withoutNotice(read.data.html) }) : read
}

/**
 * An earlier version of a stop's page as the person read it, packed and filled in then: the one they
 * approved or the one they sent back.
 */
export async function keptStopPage(
  ctx: Ctx,
  id: string,
  file: string,
  copy: KeptCopy,
): Promise<Result<{ html: string }>> {
  const located = await locate(ctx, id)
  if (!located.ok) return located
  const { task } = located.data
  const stop = await stopOfFile(ctx, task, file)
  const html = stop === null ? null : await readPageCopy(ctx, task, stop.id, copy)
  return html === null
    ? err({ code: "no_task", message: "No earlier version of this page is kept." })
    : ok({ html: withBridge(html) })
}

export async function workspaceHome(
  ctx: Ctx,
  scope: "task" | "project",
  id: string,
  file: string,
): Promise<Result<ArtifactHome>> {
  const found = await locateArtifact(ctx, scope, id, file)
  if (found.ok) return ok(found.data.home)
  if (scope === "task") {
    const task = await locate(ctx, id)
    return task.ok ? ok(taskHome(task.data.task)) : task
  }
  const project = await findProject(ctx, id)
  if (!project.ok) return project
  const home = (await projectHomes(ctx, project.data))[0]
  return home
    ? ok(home)
    : err({ code: "bad_args", message: "The project's checkout is not on disk" })
}
