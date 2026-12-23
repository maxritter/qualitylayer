// A draft's pages, assets and empty directories travel together. The receipt lives beside
// the payload, so even a draft with its own metadata moves back unchanged.
import { randomUUID } from "node:crypto"
import { basename, join, relative, sep } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type AnchoredRoot, pinNativeRoot } from "../filesystem/anchored-root.ts"
import {
  commitArtifactCopy,
  installedTreeFingerprint,
  stageArtifactCopy,
} from "../records/artifact-copy.ts"
import { artifactFileSnapshot } from "../records/artifact-identity.ts"
import {
  ARTIFACT_NAME,
  type DeletedDraft,
  folderArtifactOf,
  PROJECT_ARTIFACTS,
  TASK_ARTIFACTS,
} from "./format.ts"
import { type ArtifactHome, artifactFolder } from "./store.ts"
import {
  type ArtifactMutation,
  artifactAnchor,
  readArtifactSource,
  sourceRevision,
  workspaceFile,
} from "./workspace.ts"
import { requireUnreferenced } from "./workspace-adopt.ts"
import { rememberRevision } from "./workspace-history.ts"

const store = ".qualitylayer/deleted-artifacts"
const bin = (home: ArtifactHome) =>
  home.scope === "project" ? `${store}/project` : `${store}/tasks/${basename(home.dir)}`
const prefix = (home: ArtifactHome) =>
  home.scope === "project" ? PROJECT_ARTIFACTS : TASK_ARTIFACTS
const pathOf = (file: string) =>
  folderArtifactOf(file) ? file.slice(0, file.lastIndexOf("/")) : file

export async function folderRevision(home: ArtifactHome, file: string) {
  const root = await pinNativeRoot(home.scope === "project" ? home.root : home.dir)
  try {
    return installedTreeFingerprint(root, pathOf(file))
  } finally {
    root.close()
  }
}

function receipt(root: AnchoredRoot, home: ArtifactHome, id: string): DeletedDraft | null {
  if (!/^[a-f0-9]{64}$/.test(id)) return null
  const dir = `${bin(home)}/${id}`
  const bytes = root.read(`${dir}/draft.json`, 65536)
  if (!bytes) return null
  const text = new TextDecoder().decode(bytes)
  if (sourceRevision(text) !== id) return null
  const { name, title, file, deletedAt } = JSON.parse(text)
  if (
    typeof name !== "string" ||
    !ARTIFACT_NAME.test(name) ||
    typeof title !== "string" ||
    !Number.isFinite(deletedAt) ||
    typeof file !== "string"
  )
    return null
  const folder = folderArtifactOf(file)
  if (
    folder
      ? folder.root !== prefix(home) || folder.name !== name
      : workspaceFile(home, name) !== file
  )
    return null
  if (
    !root
      .entries(dir, 4)
      ?.some((e) => e.name === "payload" && e.kind === (folder ? "directory" : "file"))
  )
    return null
  return {
    name,
    title,
    file,
    deletedAt,
    managerRevision: id,
    ...(home.scope === "task" ? { task: home.provenance?.task?.id } : {}),
  }
}

export async function deletedDrafts(ctx: Ctx, home: ArtifactHome): Promise<DeletedDraft[]> {
  const base = artifactAnchor(home)
  if (!(await ctx.fs.exists(join(base, bin(home))))) return []
  const root = await pinNativeRoot(base)
  try {
    const out: DeletedDraft[] = []
    for (const item of root.entries(bin(home), 10000) ?? []) {
      if (item.kind !== "directory") continue
      try {
        const row = receipt(root, home, item.name)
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

function ensurePrivate(root: AnchoredRoot) {
  const marker = `${store}/.gitignore`
  if (!root.read(marker, 1024)) root.write(marker, new TextEncoder().encode("*\n"), false)
  if (new TextDecoder().decode(root.read(marker, 1024) ?? new Uint8Array()).trim() !== "*")
    throw new Error("The deleted artifacts folder is not private. Check its .gitignore.")
}

async function vacant(ctx: Ctx, home: ArtifactHome, name: string) {
  const path = join(artifactFolder(home), name)
  if ((await ctx.fs.lstat?.(path)) || (await ctx.fs.lstat?.(`${path}.html`)))
    throw new Error(
      `An artifact named “${name}” already exists. Move it or choose another name first.`,
    )
}

/** Called under the same workspace lock as individual page writes. */
export async function changeDraft(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  change: Extract<ArtifactMutation, { action: "deleteDraft" | "restoreDraft" | "copyDraft" }>,
) {
  const folder = folderArtifactOf(file)
  const name = folder?.name ?? basename(file, ".html")
  if (!ARTIFACT_NAME.test(name) || !file.startsWith(`${prefix(home)}/`))
    throw new Error("Choose a local draft.")
  const base = artifactAnchor(home)
  const project = await pinNativeRoot(base)
  try {
    const from = home.scope === "project" ? "" : `${relative(base, home.dir).split(sep).join("/")}/`
    const target = from + pathOf(file)
    if (change.action === "restoreDraft") {
      const saved = receipt(project, home, change.expected)
      if (!saved || saved.file !== file)
        throw new Error("This draft is no longer in Recently deleted.")
      await vacant(ctx, home, name)
      const dir = `${bin(home)}/${change.expected}`
      const payload = `${dir}/payload`
      if (folder) {
        const held = project.directory(payload)
        try {
          project.moveDirectoryExclusive(payload, target, held.identity)
        } finally {
          held.close()
        }
      } else project.moveExclusive(payload, target, artifactFileSnapshot(project, payload).version)
      project.unlinkFile(`${dir}/draft.json`)
      project.removeEmptyDirectory(dir)
      return { file, revision: change.expected }
    }
    const source = await readArtifactSource(ctx, home, file)
    if (!source.ok) throw new Error(source.error.message)
    const { revision, html, meta } = source.data
    const expected = change.expected
    if (!folder && expected !== revision)
      throw new Error(
        "This draft changed since it was read. Check the latest version before continuing.",
      )
    ensurePrivate(project)
    if (change.action === "copyDraft") {
      if (!folder || !ARTIFACT_NAME.test(change.name)) throw new Error("Choose a new folder name.")
      if (installedTreeFingerprint(project, target) !== expected)
        throw new Error("This draft changed. Duplicate it again.")
      await vacant(ctx, home, change.name)
      const to = `${folder.root}/${change.name}/${folder.page}`
      const stage = `${store}/copy-${randomUUID()}`
      const plan = stageArtifactCopy(
        project,
        {
          from: from + file,
          to: from + to,
          expected: revision,
          folder: { from: target, to: from + pathOf(to) },
        },
        stage,
      )
      if (installedTreeFingerprint(project, target) !== expected)
        throw new Error("This draft changed. Duplicate it again.")
      commitArtifactCopy(project, plan)
      project.removeEmptyDirectory(stage)
      return { file: to, revision }
    }
    await requireUnreferenced(ctx, home, file, !!folder)
    const text = JSON.stringify({
      name,
      title: meta.title.slice(0, 300) || name,
      file,
      deletedAt: ctx.clock.now(),
      nonce: randomUUID(),
    })
    const id = sourceRevision(text),
      dir = `${bin(home)}/${id}`
    const payload = `${dir}/payload`
    if (!folder)
      await rememberRevision({ ctx, home, file, html, action: "delete", attribute: false })
    project.write(`${dir}/draft.json`, new TextEncoder().encode(text), false)
    try {
      if (folder) {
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
      } else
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
    return { file, revision: id, deleted: true as const, stored: payload }
  } finally {
    project.close()
  }
}
