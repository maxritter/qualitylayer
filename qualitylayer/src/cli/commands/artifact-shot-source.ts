// Which HTML `artifact shot` draws.

import { runCanvas } from "../../core/artifact/canvas.ts"
import type { PackOmission } from "../../core/artifact/pack.ts"
import { revisionPage } from "../../core/artifact/revision-page.ts"
import type { ArtifactFile, ArtifactHome } from "../../core/artifact/store.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { loadShotHtml } from "./artifact-render.ts"
import { type ArtifactFlags, badArgs } from "./artifact-shared.ts"

/** The artifact to draw, where it lives, and its task when it has one. */
type ShotOf = { home: ArtifactHome; entry: ArtifactFile; task: Task | null }

/** A variation on the artifact's canvas, by its view there. */
async function loadFrameHtml(ctx: Ctx, { home, entry, task }: ShotOf, frame: string) {
  const canvas = await runCanvas(ctx, home, entry.file)
  if (!canvas.ok) return canvas
  const source = canvas.data.frames.find(({ id }) => id === frame)?.source
  const variation = canvas.data.variations.find(({ id }) => id === source)
  if (variation) return ok({ html: variation.html, packing: [] })
  return source === "original"
    ? loadShotHtml(ctx, entry, undefined, task)
    : badArgs(
        `${entry.name} has no view ${frame} on its canvas: artifact canvas ${entry.name} --json`,
      )
}

/** The page to draw: a view on its canvas, an earlier version, or the page as it is. */
export async function loadAskedHtml(
  ctx: Ctx,
  shot: ShotOf,
  { frame, revision }: ArtifactFlags,
  section: string | undefined,
): Promise<Result<{ html: string; packing: PackOmission[] }>> {
  const { home, entry, task } = shot
  if (revision !== undefined) {
    if (typeof revision !== "string" || frame !== undefined)
      return badArgs("--revision takes an id from artifact history, without --frame")
    const page = await revisionPage(ctx, home, entry.file, revision)
    return page.ok ? ok({ html: page.data.html, packing: [] }) : page
  }
  return typeof frame === "string"
    ? loadFrameHtml(ctx, shot, frame)
    : loadShotHtml(ctx, entry, section, task)
}
