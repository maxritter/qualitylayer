// What stands beside the pages of an opened version: its variations, notes and comments, put in place
// with the pages, while nobody else writes on them.

import { dirname, join } from "node:path"
import type { Ctx, Result } from "../../ctx.ts"
import type { ArtifactHome } from "../artifact/store.ts"
import { artifactAnchor, safeArtifactPath } from "../artifact/workspace.ts"
import { workspaceFolder } from "../artifact/workspace-adopt.ts"
import type { CanvasesBefore } from "./earlier.ts"
import type { OpenedPage } from "./open-artifact.ts"
import { type NextCanvas, nextCanvas } from "./open-canvas.ts"
import type { SharedComment } from "./types.ts"

async function canvasesFor(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  { shape, entry, files, canvases, comments }: OpenedPage,
): Promise<NextCanvas[]> {
  const folder = shape === "folder"
  const main = folder ? entry : "index.html"
  const own = new Set(folder ? files.map(({ path }) => path) : [main])
  const pageOf = ({ page }: SharedComment) => (page !== undefined && own.has(page) ? page : main)
  const pages = new Set([
    ...canvases.keys().filter((page) => own.has(page)),
    ...comments.map(pageOf),
  ])
  return Promise.all(
    [...pages].map((page) =>
      nextCanvas(ctx, home, folder ? `${dirname(file)}/${page}` : file, {
        canvas: canvases.get(page) ?? null,
        comments: comments.filter((comment) => pageOf(comment) === page),
      }),
    ),
  )
}

/** Nobody else writes a page or a note of these artifacts meanwhile. */
export async function withWorkspace<T>(
  ctx: Ctx,
  home: ArtifactHome,
  work: () => Promise<T>,
): Promise<T> {
  const lock = join(await workspaceFolder(ctx, home), ".workspace-lock")
  await safeArtifactPath(ctx, artifactAnchor(home), lock)
  return ctx.fs.withLock(lock, work)
}

/**
 * Puts everything that stands beside the pages in place (each canvas with its page, a comment with the
 * page it names), then the pages with `put`. When either fails, what stood beside them is as it was.
 */
export async function withBeside<T>(
  ctx: Ctx,
  home: ArtifactHome,
  { file, page }: { file: string; page: OpenedPage },
  put: (before: CanvasesBefore) => Promise<Result<T>>,
): Promise<Result<T>> {
  let canvases: NextCanvas[] = []
  // Read and written in one go: a note saved meanwhile is in what is read, or comes after it.
  const place = () =>
    withWorkspace(ctx, home, async () => {
      canvases = await canvasesFor(ctx, home, file, page)
      for (const { path, text } of canvases) await ctx.fs.atomicWrite(path, text)
    })
  const undo = () =>
    withWorkspace(ctx, home, async () => {
      for (const { path, text, before } of canvases) {
        const now = await ctx.fs.readFile(path).catch(() => null)
        // Somebody wrote on it since: that stays.
        if (now !== text) continue
        await (before === null ? ctx.fs.remove(path) : ctx.fs.atomicWrite(path, before))
      }
    })
  try {
    await place()
    const done = await put(new Map(canvases.map(({ path, before }) => [path, before])))
    if (!done.ok) await undo()
    return done
  } catch (cause) {
    await undo()
    throw cause
  }
}
