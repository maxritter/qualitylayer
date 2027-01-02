import { readFile } from "node:fs/promises"
import { deletedDrafts, folderRevision } from "../core/artifact/deleted-drafts.ts"
import { DESIGN_ENTRY, folderArtifactOf, lastingDocOf } from "../core/artifact/format.ts"
import { LASTING_FIXED } from "../core/artifact/lasting-home.ts"
import { guardRecords } from "../core/artifact/page-lock.ts"
import { revisionPage } from "../core/artifact/revision-page.ts"
import type { ArtifactHome } from "../core/artifact/store.ts"
import { versionOf, versionRows } from "../core/artifact/versions.ts"
import { keepAsItStands } from "../core/artifact/versions-keep.ts"
import { type ArtifactVersion, versionPicture } from "../core/artifact/versions-store.ts"
import {
  type ArtifactMutation,
  failure,
  mutateArtifact,
  readArtifactSource,
} from "../core/artifact/workspace.ts"
import { withVersions } from "../core/artifact/workspace-lock.ts"
import { isKeptCopy } from "../core/stop/record.ts"
import { isArchived } from "../core/task/archive.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { locate } from "./api.ts"
import { withBridge } from "./artifact-bridge.ts"
import { mutationOf } from "./artifact-mutation-body.ts"
import { findProject, projectHomes, taskHomes } from "./artifacts-list.ts"
import { keptStopPage, locateArtifact, workspaceHome } from "./artifacts-locate.ts"
import { savedByHand } from "./saved-by-hand.ts"
import type { Thumbs } from "./thumbs.ts"

/** What the App's version menu lists; `thumb` is the picture's key once it is drawn. */
export type ArtifactVersions = { versions: (ArtifactVersion & { thumb?: string })[] }

type Where = { scope: "task" | "project"; id: string; file: string }

/** A lasting design's page is its `design.json`; its history is the design workspace's own. */
const isDesignEntry = (file: string) => lastingDocOf(file)?.page === DESIGN_ENTRY

/** Versions whose pictures the menu shows at once; an older one keeps its words. */
const PICTURED = 10

async function historyOf(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  thumbs: Thumbs | undefined,
  repoId: string,
): Promise<Result<ArtifactVersions>> {
  if (isDesignEntry(file)) return ok({ versions: [] })
  const first = (await versionOf(ctx, home, file)).version === undefined
  const lasting = home.scope === "project" && home.lasting !== undefined
  // The Library's pages change in the repository, and a page may never have been shown by command: what
  // the person looks at now is a version too.
  if (first || lasting)
    await withVersions(ctx, home, () => keepAsItStands({ ctx, home, file })).catch(() => undefined)
  return ok({
    versions: await Promise.all(
      (await versionRows(ctx, home, file)).map(async ({ row, version }, at) => {
        if (at >= PICTURED || !thumbs) return version
        const { path, size } = await versionPicture(ctx, home, row)
        const thumb = thumbs.lookup(repoId, path, version.at, size)
        return thumb ? { ...version, thumb } : version
      }),
    ),
  })
}

async function sourceOf(ctx: Ctx, home: ArtifactHome, file: string, whole: boolean) {
  const read = await readArtifactSource(ctx, home, file)
  if (!whole || !read.ok || !folderArtifactOf(file) || lastingDocOf(file)) return read
  try {
    return ok({ ...read.data, folderRevision: await folderRevision(home, file) })
  } catch (cause) {
    return failure(cause)
  }
}

export async function artifactWorkspaceRead(
  ...[ctx, scope, id, file, action, whole = false, thumbs]: [
    ctx: Ctx,
    scope: "task" | "project",
    id: string,
    file: string,
    action: "source" | "history",
    whole?: boolean,
    thumbs?: Thumbs,
  ]
): Promise<Result<unknown>> {
  const home = await workspaceHome(ctx, scope, id, file)
  // A page that was just renamed or deleted is asked about once more: it has no versions here.
  if (!home.ok) return action === "history" ? ok({ versions: [] }) : home
  return action === "history"
    ? historyOf(ctx, home.data, file, thumbs, scope === "task" ? (id.split("~")[0] as string) : id)
    : sourceOf(ctx, home.data, file, whole)
}

/**
 * One kept revision as the App's frame draws it: with the files that sit beside the page today. A
 * stop's page also has two by name, `approved` and `seen`, kept whole as the person read them.
 */
export async function artifactRevisionPage(
  ctx: Ctx,
  scope: "task" | "project",
  id: string,
  file: string,
  revision: string,
): Promise<Result<{ html: string }>> {
  if (scope === "task" && isKeptCopy(revision)) return keptStopPage(ctx, id, file, revision)
  const home = await workspaceHome(ctx, scope, id, file)
  if (!home.ok) return home
  const page = await revisionPage(ctx, home.data, file, revision)
  return page.ok ? ok({ html: withBridge(page.data.html) }) : page
}

async function ensureTaskWritable(ctx: Ctx, id: string): Promise<Result<true>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const closed =
    (await isArchived(ctx, found.data.task)) ||
    ["shipped", "abandoned"].includes(found.data.task.stage)
  return closed
    ? err({ code: "bad_args", message: "This task is closed; its artifacts are read-only" })
    : ok(true)
}

export async function resolveWritableHome(
  ctx: Ctx,
  scope: "task" | "project",
  id: string,
  file: string,
) {
  if (scope === "task") {
    const writable = await ensureTaskWritable(ctx, id)
    if (!writable.ok) return writable
  }
  const home = await workspaceHome(ctx, scope, id, file)
  const lasting = home.ok && home.data.scope === "project" ? home.data.lasting : undefined
  return lasting?.fixed ? err({ code: "bad_args", message: LASTING_FIXED }) : home
}

/** Where a deleted draft can come back: the checkout of the task or project that still keeps it. */
async function restoreDraft(
  ctx: Ctx,
  { scope, id, file }: Where,
  change: ArtifactMutation,
): Promise<Result<unknown>> {
  const task = scope === "task" ? await locate(ctx, id) : null
  if (task && !task.ok) return task
  const project = task ? ok(task.data.project) : await findProject(ctx, id)
  if (!project.ok) return project
  const homes = task
    ? await taskHomes(ctx, project.data, task.data.task)
    : await projectHomes(ctx, project.data)
  for (const home of homes) {
    const kept = await deletedDrafts(ctx, home)
    if (kept.some((row) => row.managerRevision === change.expected && row.file === file))
      return mutateArtifact(ctx, home, file, change)
  }
  return err({ code: "bad_args", message: "This draft is no longer in Recently deleted." })
}

const TEXT_CHANGES = new Set<ArtifactMutation["action"]>([
  "write",
  "restore",
  "undoRestore",
  "metadata",
])

/** What the person saves over the page as it is; the records' own parts stay as they are. */
async function saveText(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  change: ArtifactMutation,
): Promise<Result<unknown>> {
  const before = change.action === "write" ? await readArtifactSource(ctx, home, file) : null
  if (before?.ok && change.action === "write") {
    const words = { before: before.data.html, after: change.html }
    const kept = await guardRecords(ctx, home, file, words)
    if (!kept.ok) return kept
  }
  // A version used again is one already, and its Undo leaves none.
  const keep = change.action === "write" || change.action === "metadata"
  return savedByHand(ctx, { home, file, step: true, keep }, () =>
    mutateArtifact(ctx, home, file, change),
  )
}

export async function artifactWorkspaceWrite(
  ctx: Ctx,
  scope: "task" | "project",
  id: string,
  file: string,
  body: Record<string, unknown>,
): Promise<Result<unknown>> {
  const home = await resolveWritableHome(ctx, scope, id, file)
  if (!home.ok) return home
  const change = mutationOf(body)
  if (!change.ok) return change
  const { action } = change.data
  if (action === "restoreDraft") return restoreDraft(ctx, { scope, id, file }, change.data)
  return TEXT_CHANGES.has(action)
    ? saveText(ctx, home.data, file, change.data)
    : mutateArtifact(ctx, home.data, file, change.data)
}

/** An artifact's thumbnail, when it is drawn: the PNG, kept by the browser for as long as its key holds. */
export async function artifactThumb(
  ...args: [
    ctx: Ctx,
    thumbs: Thumbs,
    scope: "task" | "project",
    id: string,
    file: string,
    key: string,
  ]
): Promise<Response> {
  const [ctx, thumbs, scope, id, file, key] = args
  const found = await locateArtifact(ctx, scope, id, file)
  if (!found.ok || !/^[0-9a-f]{20}$/.test(key)) return new Response("not found", { status: 404 })
  try {
    const bytes = await readFile(thumbs.file(found.data.repoId, key))
    return new Response(bytes, {
      headers: {
        "content-type": "image/png",
        "cache-control": "private, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
      },
    })
  } catch {
    return new Response("not drawn yet", { status: 404, headers: { "cache-control": "no-store" } })
  }
}
