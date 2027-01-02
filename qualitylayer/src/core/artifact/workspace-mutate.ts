import { dirname, join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { artifactAliasWrite, moveArtifactWithRecords } from "../records/record-aliases.ts"
import { carryReceived } from "../share/received.ts"
import { renameSharedArtifact } from "../share/records.ts"
import { carryCanvas, carryFolderCanvases } from "./canvas-carry.ts"
import { changeDraft, folderRevision } from "./deleted-drafts.ts"
import { folderArtifactOf } from "./format.ts"
import { guardPage } from "./page-lock.ts"
import { changeLibraryReview } from "./review-deletion.ts"
import type { ArtifactHome } from "./store.ts"
import { followDraft, followWrite } from "./versions-follow.ts"
import { applyJoin, isJoin, type JoinChange } from "./versions-join.ts"
import {
  type ArtifactMutation,
  artifactAnchor,
  boundedRead,
  checkedPath,
  failure,
  type SiblingWrite,
  safeArtifactPath,
  sourceRevision,
} from "./workspace.ts"
import {
  adoptStoredArtifact,
  ensureProjectRegistered,
  storedRoot,
  workspaceFolder,
  workspaceRecordOwner,
} from "./workspace-adopt.ts"
import { lastingRefusal, validateMutationGuards } from "./workspace-guards.ts"
import { isNewestKept, rememberRevision } from "./workspace-history.ts"
import { expectedSource, mutationPayload } from "./workspace-payload.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

type Mutated = { file: string; revision: string; deleted?: true }

/** One change, checked against the file as it is and ready to be written. */
type PreparedWrite = {
  ctx: Ctx
  home: ArtifactHome
  file: string
  nextFile: string
  path: string
  old: string | null
  current: string
  html: string
  action: ArtifactMutation["action"]
  siblings: SiblingWrite[]
  /** Of a version used again: what says so in its place. */
  note?: string
}

async function writeFile(prepared: PreparedWrite, destination: string) {
  const { ctx, home, file, nextFile, path, old, current, html, action } = prepared
  const write = async () => {
    // Its agent may write the file itself, without the lock: what it wrote since the check is not replaced.
    if (old !== null && destination === path && (await boundedRead(ctx, path)) !== old)
      throw Error("The page changed meanwhile. Look at the latest version, then try again.")
    await ctx.fs.atomicWrite(destination, html)
  }
  if (home.scope === "project") {
    const owner = () => workspaceRecordOwner(ctx, home, file)
    if (action === "rename") return moveArtifactWithRecords(ctx, await owner(), nextFile, current)
    if (old !== null && nextFile === file)
      return artifactAliasWrite(ctx, await owner(), { content: html, expected: current, write })
  }
  await write()
  if (action === "rename") await ctx.fs.remove(path)
}

async function commitArtifactWrite(prepared: PreparedWrite): Promise<Result<Mutated>> {
  const { ctx, home, file, nextFile, html, action, current } = prepared
  const destination = await checkedPath(ctx, home, nextFile)
  if (folderArtifactOf(nextFile) !== null) await ctx.fs.mkdir(dirname(destination))
  await writeFile(prepared, destination)
  await rememberRevision({ ctx, home, file: nextFile, html, action: "saved" })
  await followWrite(ctx, home, { file, nextFile, html, action, over: current, note: prepared.note })
  const written = await boundedRead(ctx, destination)
  if (written !== html) throw new Error("The artifact could not be verified after writing")
  if (action === "rename" || action === "copy")
    await carryCanvas(ctx, home, { from: file, to: nextFile, copy: action === "copy" })
  if (action === "rename" && home.scope === "project")
    await renameSharedArtifact(ctx, home.repoId, file, nextFile)
  return ok({ file: nextFile, revision: sourceRevision(written) })
}

async function prepareWrite(
  at: Pick<PreparedWrite, "ctx" | "home" | "file" | "path">,
  change: ArtifactMutation,
): Promise<Result<PreparedWrite>> {
  const { ctx, home, file, path } = at
  const source = await expectedSource(ctx, path, change)
  if (!source.ok) return source
  const { old } = source.data
  const payload = await mutationPayload(ctx, home, file, old, change)
  if (!payload.ok) return payload
  const guard = { ...at, change, html: payload.data.html, exists: old !== null }
  const siblings = await validateMutationGuards(guard)
  if (!siblings.ok) return siblings
  const { action } = change
  return ok({ ...at, ...source.data, ...payload.data, action, siblings: siblings.data })
}

export async function runLockedMutation(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  path: string,
  change: ArtifactMutation,
): Promise<Result<Mutated>> {
  const refused = lastingRefusal(home, file, change.action)
  if (refused) return refused
  await checkedPath(ctx, home, file)
  const prepared = await prepareWrite({ ctx, home, file, path }, change)
  if (!prepared.ok) return prepared
  const { old, siblings } = prepared.data
  // A text typed by hand is one version, not two: the one before it was kept when it was made.
  const again = ["write", "restore", "undoRestore"].includes(change.action)
  if (old !== null && !(again && (await isNewestKept(ctx, home, file, old))))
    await rememberRevision({ ctx, home, file, html: old, action: change.action, attribute: false })
  for (const sibling of siblings) await ctx.fs.atomicWrite(sibling.path, sibling.content)
  if (change.action !== "delete") return commitArtifactWrite(prepared.data)
  await ctx.fs.remove(path)
  await changeLibraryReview(ctx, home, file, { deleted: "permanent" })
  return ok({ file, revision: "0", deleted: true })
}

type DraftChange = Parameters<typeof changeDraft>[3]
const isDraftChange = (change: ArtifactMutation): change is DraftChange =>
  ["deleteDraft", "restoreDraft", "copyDraft"].includes(change.action)

async function mutateDraft(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  change: DraftChange,
): Promise<Result<Mutated>> {
  const free = await guardPage(ctx, home, file, { change, exists: true })
  if (!free.ok) return free
  const done = await changeDraft(ctx, home, file, change)
  if (change.action === "copyDraft") await carryFolderCanvases(ctx, home, file, done.file)
  await followDraft(ctx, home, file, change, done)
  return ok(done)
}

/** The older artifacts' files move as any draft does; the workspace is locked already. */
async function mutateJoin(ctx: Ctx, home: ArtifactHome, file: string, change: JoinChange) {
  const source = await expectedSource(ctx, await checkedPath(ctx, home, file), change)
  if (!source.ok) return source
  await applyJoin(ctx, home, file, change, async (each, action, expected) => {
    const done = await mutateDraft(ctx, home, each, { action, expected })
    if (!done.ok) throw new Error(done.error.message)
    return done.data.revision
  })
  return ok({ file, revision: source.data.current })
}

/**
 * A page in the old folder must still be what was read before its copy is made: the page of that name in
 * the artifact folder may be another one, and may hold the very text that was read.
 */
async function storedAsRead(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  change: ArtifactMutation,
): Promise<Result<unknown>> {
  if (change.action === "restoreDraft") return ok(undefined)
  if (!isDraftChange(change) || folderArtifactOf(file) === null)
    return expectedSource(ctx, await checkedPath(ctx, home, file), change)
  return (await folderRevision(home, file)) === change.expected
    ? ok(undefined)
    : bad("This draft changed since it was read. Check the latest version before continuing.")
}

export async function mutateArtifact(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  change: ArtifactMutation,
): Promise<Result<Mutated>> {
  try {
    const refused = lastingRefusal(home, file, change.action)
    if (refused) return refused
    if (home.scope === "project") await ensureProjectRegistered(ctx, home)
    const stored = storedRoot(file)
    if (stored !== null) {
      // A design stored before the rename: the save goes to the artifact folder, copied from it first
      // (its comments come along); the old files stay where they are.
      const same = await storedAsRead(ctx, home, file, change)
      if (!same.ok) return same
      const adopted = await adoptStoredArtifact(ctx, home, file, stored, change.expected)
      if (adopted !== null) return mutateArtifact(ctx, home, adopted, change)
    }
    const path = await checkedPath(ctx, home, file)
    const folder = await workspaceFolder(ctx, home)
    const lock = join(folder, ".workspace-lock")
    await safeArtifactPath(ctx, artifactAnchor(home), lock)
    const done = await ctx.fs.withLock(lock, async () =>
      isJoin(change)
        ? mutateJoin(ctx, home, file, change)
        : isDraftChange(change)
          ? mutateDraft(ctx, home, file, change)
          : runLockedMutation(ctx, home, file, path, change),
    )
    if (done.ok && (change.action === "copy" || change.action === "copyDraft"))
      await carryReceived(ctx, path, await checkedPath(ctx, home, done.data.file))
    return done
  } catch (cause) {
    return failure(cause)
  }
}
