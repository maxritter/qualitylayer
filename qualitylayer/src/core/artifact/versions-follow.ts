// What the versions of an artifact make of a change to its files: they move with it, or a new one is kept.

import type { Ctx } from "../../ctx.ts"
import type { ArtifactHome } from "./store.ts"
import { keepVersion, takeBackUse } from "./versions.ts"
import { moveVersions, trashVersions } from "./versions-store.ts"
import { type ArtifactMutation, checkedPath, readArtifactSource } from "./workspace.ts"

type Written = {
  file: string
  nextFile: string
  html: string
  action: ArtifactMutation["action"]
  /** The text it was written over. */
  over: string
  note?: string | undefined
}

/** Without an agent's session it is the person's own doing in the App. */
const byYou = (home: ArtifactHome) => !home.provenance?.captureSession

export async function followWrite(ctx: Ctx, home: ArtifactHome, written: Written) {
  const { file, nextFile, html, action, over, note } = written
  const kept = { ctx, home, file: nextFile, html, byYou: byYou(home) }
  if (action === "rename") await moveVersions(ctx, home, file, nextFile)
  if (action === "undoRestore") await takeBackUse(ctx, home, file, over)
  if (action === "restore") await keepVersion({ ...kept, note, over })
  if (action === "copy") await keepVersion(kept)
}

export async function followDraft(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  { action, expected }: { action: string; expected: string },
  done: { file: string; revision: string },
) {
  if (action === "deleteDraft") await trashVersions(ctx, home, file, { deleted: done.revision })
  if (action === "restoreDraft") await trashVersions(ctx, home, file, { restored: expected })
  if (action !== "copyDraft") return
  const copy = await readArtifactSource(ctx, home, done.file)
  if (copy.ok)
    await keepVersion({ ctx, home, file: done.file, html: copy.data.html, byYou: byYou(home) })
}

/** The page as it stands is a version too, from when it was written. */
export async function keepOpened(ctx: Ctx, home: ArtifactHome, file: string) {
  const source = await readArtifactSource(ctx, home, file)
  if (!source.ok) throw new Error(source.error.message)
  const at = (await ctx.fs.stat?.(await checkedPath(ctx, home, file)))?.mtimeMs
  const { html, revision } = source.data
  await keepVersion({ ctx, home, file, html, ...(at ? { at: Math.round(at) } : {}) })
  return revision
}
