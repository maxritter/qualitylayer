// What a change of an artifact asks for, read against the file as it is: the revision it was made on, and
// the file and text it leaves behind.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { artifactMeta, folderArtifactOf, withMeta, withTitle } from "./format.ts"
import { STORAGE_TAG } from "./pack-assets.ts"
import type { ArtifactHome } from "./store.ts"
import { findVersion } from "./versions.ts"
import { type At, lastUse, packed } from "./versions-keep.ts"
import { look } from "./versions-store.ts"
import {
  type ArtifactMutation,
  boundedRead,
  checkedPath,
  siblingPage,
  sourceRevision,
  workspaceFile,
} from "./workspace.ts"
import { resolveRestoredHtml } from "./workspace-history.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

async function copyTarget(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  name: string,
): Promise<Result<string>> {
  // A page of a folder artifact is copied or renamed beside itself, in its folder.
  const isFolder = folderArtifactOf(file) !== null
  const target = isFolder ? siblingPage(file, name) : workspaceFile(home, name)
  if (!target)
    return bad(
      isFolder
        ? "Use a page name of letters, digits, dots and dashes, ending in .html"
        : "Use a lower-case artifact name with letters, digits and dashes",
    )
  const destination = await checkedPath(ctx, home, target)
  return (await ctx.fs.exists(destination)) ? bad("That artifact already exists") : ok(target)
}

function describedAs(old: string, change: Extract<ArtifactMutation, { action: "metadata" }>) {
  const titled = change.title === undefined ? old : withTitle(old, change.title)
  return change.purpose === undefined ? titled : withMeta(titled, "description", change.purpose)
}

type Payload = Result<{ nextFile: string; html: string; note?: string }>

/** A version's source to write: with its own styles and pictures in it where the folder has others now. */
async function usable(
  at: At,
  { html, page, whole }: { html: string; page: string | null; whole?: string },
) {
  if (page === null) return html
  const now = await packed(at, html)
  if (now !== undefined && look(now) === whole) return html
  return page.replace(`<meta charset="utf-8">${STORAGE_TAG}`, "").replace(STORAGE_TAG, "")
}

async function restoredText(
  { ctx, home, file }: { ctx: Ctx; home: ArtifactHome; file: string },
  old: string | null,
  id: string,
): Promise<Payload> {
  const version = await findVersion(ctx, home, file, id)
  if (!version) {
    const kept = await resolveRestoredHtml(ctx, home, file, id)
    return kept.ok ? ok({ nextFile: file, html: kept.data }) : kept
  }
  const own = await usable({ ctx, home, file }, version)
  // The artifact keeps its name, whatever it was called in that round.
  const html = old === null ? own : withTitle(own, artifactMeta(old).title)
  return ok({ nextFile: file, html, note: `Version ${version.version} again` })
}

/** The file and the text after the change. */
export async function mutationPayload(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  old: string | null,
  change: ArtifactMutation,
): Promise<Payload> {
  const html = old ?? ""
  switch (change.action) {
    case "write":
    case "metadata":
      return ok({
        nextFile: file,
        html: change.action === "write" ? change.html : describedAs(html, change),
      })
    case "restore":
      return restoredText({ ctx, home, file }, old, change.id)
    case "undoRestore":
      return ok({
        nextFile: file,
        html: (await lastUse({ ctx, home, file }, sourceRevision(html))).html,
      })
    case "copy":
    case "rename": {
      const target = await copyTarget(ctx, home, file, change.name)
      return target.ok ? ok({ nextFile: target.data, html }) : target
    }
    default:
      return ok({ nextFile: file, html })
  }
}

const CREATES = new Set<ArtifactMutation["action"]>(["write", "restore"])

/** The file as it is, when that is still the one the change was made on. */
export async function expectedSource(
  ctx: Ctx,
  path: string,
  change: ArtifactMutation,
): Promise<Result<{ old: string | null; current: string }>> {
  const old = (await ctx.fs.exists(path)) ? await boundedRead(ctx, path) : null
  const current = old === null ? "0" : sourceRevision(old)
  if (change.expected !== current)
    return bad(
      `The artifact changed since it was read. Read its source and revision again before ${change.action === "delete" ? "deleting it" : "writing"}.`,
    )
  return old === null && !CREATES.has(change.action)
    ? bad("This artifact does not exist")
    : ok({ old, current })
}
