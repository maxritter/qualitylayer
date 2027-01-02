// The three changes to a whole draft: out of Recently deleted, into it, and a copy beside it.
import { randomUUID } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { AnchoredRoot } from "../filesystem/anchored-root.ts"
import {
  commitArtifactCopy,
  installedTreeFingerprint,
  stageArtifactCopy,
} from "../records/artifact-copy.ts"
import { artifactFileSnapshot } from "../records/artifact-identity.ts"
import { DELETED_STORE, deletedFolder, readReceipt } from "./deleted-draft-receipt.ts"
import { ARTIFACT_NAME, folderArtifactOf } from "./format.ts"
import { changeLibraryReview } from "./review-deletion.ts"
import { type ArtifactHome, artifactFolder } from "./store.ts"
import { bringingBack, settingAside, settleNames } from "./versions-names.ts"
import { type ArtifactSource, artifactAnchor, sourceRevision } from "./workspace.ts"
import { requireUnreferenced } from "./workspace-adopt.ts"
import { rememberRevision } from "./workspace-history.ts"

export type DraftPlace = {
  ctx: Ctx
  home: ArtifactHome
  project: AnchoredRoot
  file: string
  name: string
  folder: ReturnType<typeof folderArtifactOf>
  /** The home's folder below the anchored root: empty, or ending in a slash. */
  from: string
  /** The draft below the anchored root: its folder, or its single page. */
  target: string
}

/** A folder draft's folder, or a single page itself. */
export const draftPath = (file: string) =>
  folderArtifactOf(file) ? file.slice(0, file.lastIndexOf("/")) : file

function ensurePrivate(root: AnchoredRoot) {
  const marker = `${DELETED_STORE}/.gitignore`
  if (!root.read(marker, 1024)) root.write(marker, new TextEncoder().encode("*\n"), false)
  if (new TextDecoder().decode(root.read(marker, 1024) ?? new Uint8Array()).trim() !== "*")
    throw new Error("The deleted artifacts folder is not private. Check its .gitignore.")
}

export async function requireVacant(ctx: Ctx, home: ArtifactHome, name: string) {
  const path = join(artifactFolder(home), name)
  if ((await ctx.fs.lstat?.(path)) || (await ctx.fs.lstat?.(`${path}.html`)))
    throw new Error(
      `An artifact named “${name}” already exists. Move it or choose another name first.`,
    )
}

export async function restoreDraft(place: DraftPlace, expected: string) {
  const { ctx, home, project, file, target } = place
  const saved = readReceipt(project, home, expected)
  if (!saved || saved.file !== file) throw new Error("This draft is no longer in Recently deleted.")
  await requireVacant(ctx, home, place.name)
  await bringingBack(ctx, home, file, expected)
  const dir = `${deletedFolder(home)}/${expected}`
  const payload = `${dir}/payload`
  if (place.folder) {
    const held = project.directory(payload)
    try {
      project.moveDirectoryExclusive(payload, target, held.identity)
    } finally {
      held.close()
    }
  } else project.moveExclusive(payload, target, artifactFileSnapshot(project, payload).version)
  await settleNames(ctx, home)
  project.unlinkFile(`${dir}/draft.json`)
  project.removeEmptyDirectory(dir)
  await changeLibraryReview(ctx, home, file, { restored: expected })
  return { file, revision: expected }
}

export async function copyDraft(
  place: DraftPlace,
  { name, expected }: { name: string; expected: string },
  revision: string,
) {
  const { ctx, home, project, file, folder, from, target } = place
  ensurePrivate(project)
  if (!folder || !ARTIFACT_NAME.test(name)) throw new Error("Choose a new folder name.")
  const requireUnchanged = () => {
    if (installedTreeFingerprint(project, target) !== expected)
      throw new Error("This draft changed. Duplicate it again.")
  }
  requireUnchanged()
  await requireVacant(ctx, home, name)
  const to = `${folder.root}/${name}/${folder.page}`
  const stage = `${DELETED_STORE}/copy-${randomUUID()}`
  const plan = stageArtifactCopy(
    project,
    {
      from: from + file,
      to: from + to,
      expected: revision,
      folder: { from: target, to: from + draftPath(to) },
    },
    stage,
  )
  requireUnchanged()
  commitArtifactCopy(project, plan)
  project.removeEmptyDirectory(stage)
  return { file: to, revision }
}

/** Moves the folder aside, and back again when it changed while it moved. */
function setFolderAside(
  { project, target }: DraftPlace,
  { payload, expected }: { payload: string; expected: string },
) {
  const held = project.directory(target)
  try {
    if (installedTreeFingerprint(project, target) !== expected)
      throw new Error(
        "This draft changed since it was read. Check the latest version before continuing.",
      )
    project.moveDirectoryExclusive(target, payload, held.identity)
    try {
      if (installedTreeFingerprint(project, payload) !== expected)
        throw new Error("This draft changed. Nothing was deleted.")
    } catch (cause) {
      project.moveDirectoryExclusive(payload, target, held.identity)
      throw cause
    }
  } finally {
    held.close()
  }
}

export async function deleteDraft(
  place: DraftPlace,
  { revision, html, meta }: ArtifactSource,
  expected: string,
) {
  const { ctx, home, project, file, name, folder, target } = place
  ensurePrivate(project)
  await requireUnreferenced(ctx, home, file, !!folder)
  const text = JSON.stringify({
    name,
    title: meta.title.slice(0, 300) || name,
    file,
    deletedAt: ctx.clock.now(),
    nonce: randomUUID(),
  })
  const id = sourceRevision(text)
  const dir = `${deletedFolder(home)}/${id}`
  const payload = `${dir}/payload`
  if (!folder) await rememberRevision({ ctx, home, file, html, action: "delete", attribute: false })
  project.write(`${dir}/draft.json`, new TextEncoder().encode(text), false)
  try {
    await settingAside(ctx, home, file, {
      receipt: id,
      payload: join(artifactAnchor(home), payload),
    })
    if (folder) setFolderAside(place, { payload, expected })
    else
      project.moveExclusive(
        target,
        payload,
        artifactFileSnapshot(project, target, revision).version,
      )
  } catch (cause) {
    if (!project.entries(dir, 4)?.some((e) => e.name === "payload")) {
      project.unlinkFile(`${dir}/draft.json`)
      project.removeEmptyDirectory(dir)
    }
    throw cause
  }
  await settleNames(ctx, home)
  await changeLibraryReview(ctx, home, file, { deleted: id })
  return { file, revision: id, deleted: true as const, stored: payload }
}
