// Where a deleted draft is kept, and the receipt beside it that says what it was.
import { basename } from "node:path"
import type { AnchoredRoot } from "../filesystem/anchored-root.ts"
import {
  ARTIFACT_NAME,
  type DeletedDraft,
  folderArtifactOf,
  PROJECT_ARTIFACTS,
  TASK_ARTIFACTS,
} from "./format.ts"
import type { ArtifactHome } from "./store.ts"
import { sourceRevision, workspaceFile } from "./workspace.ts"

export const DELETED_STORE = ".qualitylayer/deleted-artifacts"

export const deletedFolder = (home: ArtifactHome) =>
  home.scope === "project"
    ? `${DELETED_STORE}/project`
    : `${DELETED_STORE}/tasks/${basename(home.dir)}`

export const draftsRoot = (home: ArtifactHome) =>
  home.scope === "project" ? PROJECT_ARTIFACTS : TASK_ARTIFACTS

type SavedDraft = Pick<DeletedDraft, "name" | "title" | "file" | "deletedAt">

function savedDraft(text: string): SavedDraft | null {
  const { name, title, file, deletedAt } = JSON.parse(text)
  const named = typeof name === "string" && ARTIFACT_NAME.test(name)
  const described = typeof title === "string" && typeof file === "string"
  return named && described && Number.isFinite(deletedAt) ? { name, title, file, deletedAt } : null
}

/** The receipt names a draft of this home, so a changed one cannot send a file elsewhere. */
function belongsTo(home: ArtifactHome, { name, file }: SavedDraft): boolean {
  const folder = folderArtifactOf(file)
  return folder
    ? folder.root === draftsRoot(home) && folder.name === name
    : workspaceFile(home, name) === file
}

function holdsPayload(root: AnchoredRoot, dir: string, file: string): boolean {
  const kind = folderArtifactOf(file) ? "directory" : "file"
  return root.entries(dir, 4)?.some((e) => e.name === "payload" && e.kind === kind) === true
}

export function readReceipt(
  root: AnchoredRoot,
  home: ArtifactHome,
  id: string,
): DeletedDraft | null {
  if (!/^[a-f0-9]{64}$/.test(id)) return null
  const dir = `${deletedFolder(home)}/${id}`
  const bytes = root.read(`${dir}/draft.json`, 65536)
  if (!bytes) return null
  const text = new TextDecoder().decode(bytes)
  if (sourceRevision(text) !== id) return null
  const saved = savedDraft(text)
  if (!saved || !belongsTo(home, saved) || !holdsPayload(root, dir, saved.file)) return null
  return {
    ...saved,
    managerRevision: id,
    ...(home.scope === "task" ? { task: home.provenance?.task?.id } : {}),
  }
}
