// A page that gets another name, or a copy, takes the variations and notes beside it along: their file
// is named by the page's own address.

import { randomUUID } from "node:crypto"
import { basename, dirname } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { SavedCanvas } from "./canvas-steps.ts"
import { CANVAS_MAX, canvasPath } from "./canvas-store.ts"
import type { ArtifactHome } from "./store.ts"
import { artifactAnchor, boundedRead, checkedPath, safeArtifactPath } from "./workspace.ts"

/** The same views for a copy: each variation is its own from here on, and there is nothing to undo. */
function ownCopy({ version, layout, variations }: SavedCanvas): SavedCanvas {
  const ids = new Map(variations.map(({ id }) => [id, randomUUID() as string]))
  const next = (id: string) => ids.get(id) ?? id
  return {
    version,
    revision: randomUUID(),
    past: [],
    future: [],
    layout: {
      ...layout,
      frames: layout.frames.map((frame) => ({ ...frame, source: next(frame.source) })),
    },
    variations: variations.map(({ previous: _before, next: _after, ...variation }) => ({
      ...variation,
      id: next(variation.id),
    })),
  }
}

/** Under the folder's lock, once the page stands at `to`. One left there by an earlier page goes. */
export async function carryCanvas(
  ctx: Ctx,
  home: ArtifactHome,
  { from, to, copy }: { from: string; to: string; copy: boolean },
): Promise<void> {
  const [old, path] = [canvasPath(home, from), canvasPath(home, to)]
  for (const each of [old, path]) await safeArtifactPath(ctx, artifactAnchor(home), each)
  if (!(await ctx.fs.exists(old))) {
    if (await ctx.fs.exists(path)) await ctx.fs.remove(path)
    return
  }
  const text = await boundedRead(ctx, old, CANVAS_MAX)
  await ctx.fs.atomicWrite(path, copy ? JSON.stringify(ownCopy(JSON.parse(text))) : text)
  if (!copy) await ctx.fs.remove(old)
}

/** The same for every page of a folder that was duplicated. */
export async function carryFolderCanvases(
  ctx: Ctx,
  home: ArtifactHome,
  from: string,
  to: string,
): Promise<void> {
  const pages = await ctx.fs.readdir(dirname(await checkedPath(ctx, home, to)))
  const beside = (file: string, page: string) => `${file.slice(0, -basename(file).length)}${page}`
  for (const page of pages.filter((name) => name.endsWith(".html")))
    await carryCanvas(ctx, home, { from: beside(from, page), to: beside(to, page), copy: true })
}
