// The page itself, changed from its canvas or by hand: written through the same guards and history as any
// save, with the canvas remembering it as the last change so Undo can put it back.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { CanvasStep, Direction } from "./canvas-steps.ts"
import { type OpenCanvas, serialized } from "./canvas-store.ts"
import { pageLock } from "./page-lock.ts"
import type { ArtifactHome } from "./store.ts"
import { type ArtifactSource, checkedPath, sourceRevision } from "./workspace.ts"
import { ensureProjectRegistered } from "./workspace-adopt.ts"
import { artifactHistory, resolveRestoredHtml } from "./workspace-history.ts"
import { runLockedMutation } from "./workspace-mutate.ts"

export async function requireEditable(ctx: Ctx, home: ArtifactHome, file: string) {
  const locked = await pageLock(ctx, home, file)
  if (locked !== null) throw Error(locked)
}

/** An earlier text of this file from its revision history; undefined when it is not kept. */
export async function keptText(ctx: Ctx, home: ArtifactHome, file: string, revision: string) {
  const history = await artifactHistory(ctx, home, file)
  const match = history.ok && history.data.revisions.find((v) => v.revision === revision)
  if (!match) return undefined
  const restored = await resolveRestoredHtml(ctx, home, file, match.id)
  return restored.ok && sourceRevision(restored.data) === revision ? restored.data : undefined
}

/** Write the original's text and the workspace that remembers it as the last change. */
export async function writeOriginal(
  { ctx, home, file, path, saved, source }: OpenCanvas,
  html: string,
): Promise<Result<ArtifactSource>> {
  await requireEditable(ctx, home, file)
  if (home.scope === "project") await ensureProjectRegistered(ctx, home)
  const data = serialized(saved)
  const updated = await runLockedMutation(ctx, home, file, await checkedPath(ctx, home, file), {
    action: "write",
    expected: source.revision,
    html,
  })
  if (!updated.ok) return updated
  await ctx.fs.atomicWrite(path, data)
  return ok({ ...source, html, revision: updated.data.revision })
}

export async function restoreOriginal(
  canvas: OpenCanvas,
  step: Extract<CanvasStep, { on: "original" }>,
  direction: Direction,
): Promise<Result<ArtifactSource>> {
  const wanted = direction === "undo" ? step.from : step.to
  const html = await keptText(canvas.ctx, canvas.home, canvas.file, wanted)
  if (html === undefined)
    throw Error("That version is no longer kept. Source and history lists the ones that are.")
  return writeOriginal(canvas, html)
}
