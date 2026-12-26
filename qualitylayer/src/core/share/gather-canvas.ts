// The variations and notes beside a page, without what is only this person's: the steps to undo and
// redo, and the texts a variation had before.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { SavedCanvas } from "../artifact/canvas-steps.ts"
import type { CanvasLayout } from "../artifact/canvas-types.ts"
import { type ArtifactHome, artifactFolder } from "../artifact/store.ts"
import {
  artifactAnchor,
  boundedRead,
  safeArtifactPath,
  sourceRevision,
} from "../artifact/workspace.ts"
import { type SharedFile, textFile } from "./bundle.ts"
import { type Cleaner, cleaned } from "./clean.ts"

export type SharedCanvas = {
  layout: CanvasLayout
  variations: { id: string; html: string; basedOn: string }[]
}

const CANVAS_MAX_BYTES = 16 * 1024 * 1024

/** The canvas file of an artifact's page, named by the page's own address. */
export const canvasPath = (home: ArtifactHome, file: string): string =>
  join(artifactFolder(home), `.ql-canvas-${sourceRevision(file)}.json`)

export async function savedCanvas(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
): Promise<SavedCanvas | null> {
  const path = canvasPath(home, file)
  if (!(await ctx.fs.exists(path))) return null
  await safeArtifactPath(ctx, artifactAnchor(home), path)
  return JSON.parse(await boundedRead(ctx, path, CANVAS_MAX_BYTES)) as SavedCanvas
}

/** The parts of a layout by name, so nothing a later canvas keeps beside them leaves unseen. */
const cleanLayout = ({ frames, links, pages }: CanvasLayout, clean: Cleaner): CanvasLayout =>
  cleaned({ frames, links, pages }, clean)

/** One page's canvas as it travels; null while the page has nothing beside it. */
export async function gatherCanvas(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  clean: Cleaner,
): Promise<SharedFile | null> {
  const saved = await savedCanvas(ctx, home, file)
  if (saved === null || saved.layout.frames.every((frame) => frame.source === "original"))
    return null
  const canvas: SharedCanvas = {
    layout: cleanLayout(saved.layout, clean),
    variations: saved.variations.map(({ id, html, basedOn }) => ({
      id,
      html: clean(html),
      basedOn,
    })),
  }
  const page = file.split("/").at(-1) ?? "index.html"
  return textFile(`${page}.json`, JSON.stringify(canvas))
}
