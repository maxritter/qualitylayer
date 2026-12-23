import { readFile } from "node:fs/promises"
import { deletedDrafts, folderRevision } from "../core/artifact/deleted-drafts.ts"
import { DESIGN_ENTRY, folderArtifactOf, lastingDocOf } from "../core/artifact/format.ts"
import { LASTING_FIXED } from "../core/artifact/lasting-home.ts"
import { revisionPage } from "../core/artifact/revision-page.ts"
import {
  type ArtifactMutation,
  artifactHistory,
  failure,
  keepChangedRevisions,
  mutateArtifact,
  readArtifactSource,
} from "../core/artifact/workspace.ts"
import { isKeptCopy } from "../core/stop/record.ts"
import { isArchived } from "../core/task/archive.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { locate } from "./api.ts"
import { withBridge } from "./artifact-bridge.ts"
import { findProject, projectHomes, taskHomes } from "./artifacts-list.ts"
import { keptStopPage, locateArtifact, workspaceHome } from "./artifacts-locate.ts"
import type { Thumbs } from "./thumbs.ts"

/** A lasting design's page is its `design.json`; its history is the design workspace's own. */
const isDesignEntry = (file: string) => lastingDocOf(file)?.page === DESIGN_ENTRY

export async function artifactWorkspaceRead(
  ctx: Ctx,
  scope: "task" | "project",
  id: string,
  file: string,
  action: "source" | "history",
  whole = false,
): Promise<Result<unknown>> {
  const home = await workspaceHome(ctx, scope, id, file)
  if (!home.ok) return home
  if (action === "history") {
    if (isDesignEntry(file)) return ok({ revisions: [] })
    // An agent may have edited the file without showing it: that change is a revision too.
    await keepChangedRevisions(ctx, home.data, [file], false).catch(() => undefined)
    return artifactHistory(ctx, home.data, file)
  }
  const read = await readArtifactSource(ctx, home.data, file)
  if (!whole || !read.ok || !folderArtifactOf(file) || lastingDocOf(file)) return read
  try {
    return ok({ ...read.data, folderRevision: await folderRevision(home.data, file) })
  } catch (cause) {
    return failure(cause)
  }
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

function parseMutation(body: Record<string, unknown>, expected: string): Result<ArtifactMutation> {
  let change: ArtifactMutation | null = null
  if (body.action === "deleteDraft" || body.action === "restoreDraft")
    return ok({ action: body.action, expected })
  if (body.action === "copyDraft" && typeof body.name === "string")
    return ok({ action: "copyDraft", expected, name: body.name })
  if (body.action === "write" && typeof body.html === "string") {
    change = { action: "write", html: body.html, expected }
  } else if (
    body.action === "metadata" &&
    (typeof body.title === "string" || typeof body.purpose === "string")
  ) {
    change = {
      action: "metadata",
      expected,
      ...(typeof body.title === "string" ? { title: body.title.slice(0, 300) } : {}),
      ...(typeof body.purpose === "string" ? { purpose: body.purpose.slice(0, 2000) } : {}),
    }
  } else if (
    (body.action === "copy" || body.action === "rename") &&
    typeof body.name === "string"
  ) {
    change = { action: body.action, name: body.name, expected }
  } else if (body.action === "delete") {
    change = { action: "delete", expected }
  } else if (body.action === "restore" && typeof body.id === "string") {
    change = { action: "restore", id: body.id, expected }
  }
  return change
    ? ok(change)
    : err({ code: "bad_args", message: "Unknown artifact operation or missing fields" })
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

async function verifyDeleteRevision(
  ctx: Ctx,
  home: Parameters<typeof readArtifactSource>[1],
  file: string,
  expected: string,
): Promise<Result<true>> {
  const source = await readArtifactSource(ctx, home, file)
  if (!source.ok) return source
  if (source.data.revision !== expected) {
    return err({
      code: "bad_args",
      message:
        "The artifact changed since it was read. Read its source and revision again before deleting it.",
    })
  }
  return ok(true)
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

export async function artifactWorkspaceWrite(
  ctx: Ctx,
  scope: "task" | "project",
  id: string,
  file: string,
  body: Record<string, unknown>,
): Promise<Result<unknown>> {
  const home = await resolveWritableHome(ctx, scope, id, file)
  if (!home.ok) return home
  const expected = body.expected
  if (typeof expected !== "string" || !/^(?:0|[a-f0-9]{64})$/.test(expected)) {
    return err({
      code: "bad_args",
      message: "Read the source revision before changing an artifact",
    })
  }
  const change = parseMutation(body, expected)
  if (!change.ok) return change
  if (change.data.action === "restoreDraft") {
    const task = scope === "task" ? await locate(ctx, id) : null
    if (task && !task.ok) return task
    const project = task ? ok(task.data.project) : await findProject(ctx, id)
    if (!project.ok) return project
    const homes = task
      ? await taskHomes(ctx, project.data, task.data.task)
      : await projectHomes(ctx, project.data)
    for (const candidate of homes) {
      if (
        (await deletedDrafts(ctx, candidate)).some(
          (row) => row.managerRevision === expected && row.file === file,
        )
      )
        return mutateArtifact(ctx, candidate, file, change.data)
    }
    return err({ code: "bad_args", message: "This draft is no longer in Recently deleted." })
  }
  if (change.data.action === "delete" && scope === "task") {
    const verified = await verifyDeleteRevision(ctx, home.data, file, expected)
    if (!verified.ok) return verified
  }
  return mutateArtifact(ctx, home.data, file, change.data)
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
