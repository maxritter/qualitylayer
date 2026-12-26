// A draft's pages, assets and empty directories travel together. The receipt lives beside
// the payload, so even a draft with its own metadata moves back unchanged.
import { basename, join, relative, sep } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { pinNativeRoot } from "../filesystem/anchored-root.ts"
import { installedTreeFingerprint } from "../records/artifact-copy.ts"
import {
  copyDraft,
  type DraftPlace,
  deleteDraft,
  draftPath,
  restoreDraft,
} from "./deleted-draft-moves.ts"
import { deletedFolder, draftsRoot, readReceipt } from "./deleted-draft-receipt.ts"
import { ARTIFACT_NAME, type DeletedDraft, folderArtifactOf } from "./format.ts"
import type { ArtifactHome } from "./store.ts"
import { type ArtifactMutation, artifactAnchor, readArtifactSource } from "./workspace.ts"

type DraftChange = Extract<
  ArtifactMutation,
  { action: "deleteDraft" | "restoreDraft" | "copyDraft" }
>

export async function folderRevision(home: ArtifactHome, file: string) {
  const root = await pinNativeRoot(home.scope === "project" ? home.root : home.dir)
  try {
    return installedTreeFingerprint(root, draftPath(file))
  } finally {
    root.close()
  }
}

export async function deletedDrafts(ctx: Ctx, home: ArtifactHome): Promise<DeletedDraft[]> {
  const base = artifactAnchor(home)
  if (!(await ctx.fs.exists(join(base, deletedFolder(home))))) return []
  const root = await pinNativeRoot(base)
  try {
    const out: DeletedDraft[] = []
    for (const item of root.entries(deletedFolder(home), 10000) ?? []) {
      if (item.kind !== "directory") continue
      try {
        const row = readReceipt(root, home, item.name)
        if (row) out.push(row)
      } catch {
        /* Ignore an unreadable receipt, never its surviving payload. */
      }
    }
    return out.sort((a, b) => b.deletedAt - a.deletedAt)
  } finally {
    root.close()
  }
}

async function applyChange(place: DraftPlace, change: DraftChange) {
  if (change.action === "restoreDraft") return restoreDraft(place, change.expected)
  const source = await readArtifactSource(place.ctx, place.home, place.file)
  if (!source.ok) throw new Error(source.error.message)
  if (!place.folder && change.expected !== source.data.revision)
    throw new Error(
      "This draft changed since it was read. Check the latest version before continuing.",
    )
  return change.action === "copyDraft"
    ? copyDraft(place, change, source.data.revision)
    : deleteDraft(place, source.data, change.expected)
}

/** Called under the same workspace lock as individual page writes. */
export async function changeDraft(ctx: Ctx, home: ArtifactHome, file: string, change: DraftChange) {
  const folder = folderArtifactOf(file)
  const name = folder?.name ?? basename(file, ".html")
  if (!ARTIFACT_NAME.test(name) || !file.startsWith(`${draftsRoot(home)}/`))
    throw new Error("Choose a local draft.")
  const base = artifactAnchor(home)
  const project = await pinNativeRoot(base)
  try {
    const from = home.scope === "project" ? "" : `${relative(base, home.dir).split(sep).join("/")}/`
    const target = from + draftPath(file)
    return await applyChange({ ctx, home, project, file, name, folder, from, target }, change)
  } finally {
    project.close()
  }
}
