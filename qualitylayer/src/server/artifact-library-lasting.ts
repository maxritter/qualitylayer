import { join } from "node:path"
import {
  ARTIFACT_NAME,
  type ArtifactHistoryList,
  type BrokenArtifact,
  type LastingArtifact,
  lastingDoc,
} from "../core/artifact/format.ts"
import {
  type LastingEntry,
  type LastingRead,
  listLasting,
  pageTitle,
  readLasting,
} from "../core/artifact/lasting.ts"
import { type CommitOwners, commitOwners, folderHistory } from "../core/artifact/lasting-history.ts"
import { libraryRevision } from "../core/artifact/library-manage.ts"
import { stampFolder } from "../core/artifact/pack.ts"
import { versionOf } from "../core/artifact/versions.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import type { Project } from "./api.ts"
import { badLibraryArg, rootsOf, taskId, tasksOf } from "./artifact-library-tasks.ts"
import { packFolderPage } from "./artifact-pack.ts"
import { findProject } from "./artifacts.ts"
import type { Thumbs } from "./thumbs.ts"

type DescribeInput = {
  ctx: Ctx
  project: Project
  root: string
  read: LastingRead
  thumbs: Thumbs | undefined
  owners: () => Promise<CommitOwners>
}

async function describeLasting(input: DescribeInput): Promise<LastingArtifact | BrokenArtifact> {
  const { ctx, project, root, read, thumbs, owners } = input
  const stamp = await stampFolder(read.dir)
  if (!stamp.ok) return { name: read.name, broken: true, reason: stamp.error.message }
  const pages = await Promise.all(
    read.pages.map(async (page) => ({
      file: lastingDoc(read.name, page),
      page,
      title: await pageTitle(join(read.dir, page), page),
      thumb:
        thumbs?.lookup(
          project.id,
          join(read.dir, page),
          stamp.data.mtimeMs,
          stamp.data.size,
          async () => {
            if (read.config.kind === "design") return null
            const packed = await packFolderPage(read.dir, page)
            return packed.ok ? packed.data.html : null
          },
        ) ?? null,
    })),
  )
  const history = await folderHistory(ctx, root, read.folder, await owners())
  const managerRevision = await libraryRevision(read)
  return {
    name: read.name,
    ...(read.config.kind !== undefined ? { kind: read.config.kind } : {}),
    title: read.config.title,
    purpose: read.config.purpose,
    entry: read.pages[0] as string,
    folder: read.folder,
    ...(read.config.claudeDesign !== undefined ? { claudeDesign: read.config.claudeDesign } : {}),
    pages,
    thumb: pages[0]?.thumb ?? null,
    updated: Math.max(stamp.data.mtimeMs, read.configUpdatedAt),
    revision: stamp.data.key,
    ...(managerRevision.ok ? { managerRevision: managerRevision.data } : {}),
    ...(read.config.archivedAt !== undefined ? { archivedAt: read.config.archivedAt } : {}),
    ...(read.config.deletedAt !== undefined ? { deletedAt: read.config.deletedAt } : {}),
    ...(await versionOf(
      ctx,
      { scope: "project", root, repoId: project.id },
      lastingDoc(read.name, read.pages[0] as string),
    )),
    lastChange: history.entries[0] ?? null,
    changing: [],
    alsoIn: [],
  }
}

function shouldReplaceLasting(
  had: LastingArtifact | BrokenArtifact | undefined,
  next: LastingArtifact | BrokenArtifact,
): boolean {
  if (had === undefined) return true
  if ("broken" in had) return !("broken" in next)
  return !("broken" in next) && had.updated < next.updated
}

export type LastingQuery = {
  ctx: Ctx
  project: Project
  thumbs: Thumbs | undefined
  owners: () => Promise<CommitOwners>
  only?: string
}

async function resolveEntry(
  query: LastingQuery,
  root: string,
  entry: LastingEntry,
): Promise<LastingArtifact | BrokenArtifact> {
  if (!entry.ok) return { name: entry.name, broken: true, reason: entry.reason }
  return describeLasting({
    ctx: query.ctx,
    project: query.project,
    root,
    read: entry.read,
    thumbs: query.thumbs,
    owners: query.owners,
  })
}

/** A project's lasting artifacts across its checkouts: one name once, its newest. */
export async function lastingOf(
  query: LastingQuery,
): Promise<(LastingArtifact | BrokenArtifact)[]> {
  const byName = new Map<string, LastingArtifact | BrokenArtifact>()
  for (const root of await rootsOf(query.ctx, query.project)) {
    const entries = await listLasting(root)
    for (const entry of entries) {
      if (query.only !== undefined && entry.name !== query.only) continue
      const next = await resolveEntry(query, root, entry)
      if (shouldReplaceLasting(byName.get(entry.name), next)) byName.set(entry.name, next)
    }
  }
  return [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

/** A lasting artifact's commits (newest first, capped), each with its task when a task made it. */
export async function lastingArtifactHistory(
  ctx: Ctx,
  projectId: string,
  name: string,
): Promise<Result<ArtifactHistoryList>> {
  const project = await findProject(ctx, projectId)
  if (!project.ok) return project
  if (!ARTIFACT_NAME.test(name)) return badLibraryArg(`"${name}" is not an artifact name`)
  for (const root of await rootsOf(ctx, project.data)) {
    const read = await readLasting(root, name, { includeDeleted: true })
    if (!read.ok) continue
    const owners = await commitOwners(
      ctx,
      (await tasksOf(ctx, project.data)).map((t) => ({
        id: taskId(t),
        title: t.title,
        runtimeDir: t.runtimeDir,
      })),
    )
    return ok(await folderHistory(ctx, root, read.data.folder, owners))
  }
  return err({ code: "no_task", message: `${name} is not a lasting artifact of this project` })
}
