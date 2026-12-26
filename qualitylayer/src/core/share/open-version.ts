// A later version of a page that is here already takes its place. The page as it was goes into the
// artifact's history first, whole: a folder's pages with the files they used inside them.

import { readFile, rm } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { packFolderPage } from "../../server/artifact-pack.ts"
import { DESIGN_ENTRY } from "../artifact/format.ts"
import { listFiles } from "../artifact/lasting-files.ts"
import { pageLock } from "../artifact/page-lock.ts"
import {
  artifactAnchor,
  mutateArtifact,
  safeArtifactPath,
  sourceRevision,
} from "../artifact/workspace.ts"
import { workspaceFolder } from "../artifact/workspace-adopt.ts"
import { rememberRevision } from "../artifact/workspace-history.ts"
import type { SharedArtifact } from "./gather.ts"
import {
  describedPage,
  type OpenedPage,
  openBeside,
  openFailed,
  writeFiles,
} from "./open-artifact.ts"
import { DESIGN_FILE, sharedPath } from "./paths.ts"
import { shareRefused } from "./refusal.ts"

const asCopy = (why: string) =>
  shareRefused("refused", `${why} Open it as a separate copy instead.`)

/** The history shows one page at a time, so each goes in as one file that needs nothing else. */
async function rememberFolder(ctx: Ctx, { home, entry }: SharedArtifact): Promise<void> {
  const { folder } = entry
  if (!folder) return
  for (const page of folder.pages.filter((name) => name.endsWith(".html"))) {
    const packed = await packFolderPage(folder.dir, page)
    if (!packed.ok) throw new Error(packed.error.message)
    const file = `${dirname(entry.file)}/${page}`
    await rememberRevision({ ctx, home, file, html: packed.data.html, action: "saved" })
  }
}

/** Files of the earlier version that the new one no longer has. */
async function removeOld(dir: string, page: OpenedPage): Promise<void> {
  const listed = await listFiles(dir)
  if (!listed.ok) throw new Error(listed.error.message)
  const next = new Set(page.files.map(({ path }) => path))
  const ours = (path: string) =>
    page.shape === "design" ? DESIGN_FILE.test(path) : sharedPath(path)
  for (const path of listed.data.filter((each) => ours(each) && !next.has(each)))
    await rm(join(dir, path))
}

async function replaceFolder(
  ctx: Ctx,
  artifact: SharedArtifact,
  page: OpenedPage,
): Promise<Result<string>> {
  const { home, entry } = artifact
  const dir = entry.folder?.dir ?? dirname(entry.path)
  const lock = join(await workspaceFolder(ctx, home), ".workspace-lock")
  await safeArtifactPath(ctx, artifactAnchor(home), lock)
  return ctx.fs.withLock(lock, async () => {
    for (const { path } of page.files) await safeArtifactPath(ctx, dirname(dir), join(dir, path))
    await rememberFolder(ctx, artifact)
    await writeFiles(dir, page, basename(entry.path) !== DESIGN_ENTRY)
    await removeOld(dir, page)
    return ok(entry.file)
  })
}

async function replacePage(
  ctx: Ctx,
  { home, entry }: SharedArtifact,
  page: OpenedPage,
): Promise<Result<string>> {
  const written = await mutateArtifact(ctx, home, entry.file, {
    action: "write",
    expected: sourceRevision(await readFile(entry.path, "utf8")),
    html: describedPage(page),
  })
  return written.ok ? ok(written.data.file) : written
}

const isDesign = ({ entry }: SharedArtifact): boolean => basename(entry.path) === DESIGN_ENTRY

/** Whether the files that came can stand where the ones here do. */
function sameLayout(artifact: SharedArtifact, page: OpenedPage): boolean {
  if (page.shape === "design") return artifact.entry.folder !== undefined
  if (page.shape === "folder") return artifact.entry.folder !== undefined && !isDesign(artifact)
  return artifact.entry.folder === undefined
}

/** Why one of its pages is not written any more: an approved Plan shows it, or its task is closed. */
async function lockOf(ctx: Ctx, { home, entry }: SharedArtifact): Promise<string | null> {
  const files = entry.folder?.pages.map((page) => `${dirname(entry.file)}/${page}`) ?? [entry.file]
  for (const file of files) {
    const why = await pageLock(ctx, home, file)
    if (why !== null) return why
  }
  return null
}

/** Puts the opened version over the artifact that is here; its variations and notes stay beside it. */
export async function openOver(
  ctx: Ctx,
  artifact: SharedArtifact,
  page: OpenedPage,
): Promise<Result<{ name: string; file: string }>> {
  const { home, entry } = artifact
  const locked = await lockOf(ctx, artifact)
  if (locked !== null) return err({ code: "bad_args", message: locked })
  if (!sameLayout(artifact, page)) return asCopy("This version is laid out differently.")
  try {
    const file = entry.folder
      ? await replaceFolder(ctx, artifact, page)
      : await replacePage(ctx, artifact, page)
    if (!file.ok) return file
    await openBeside(ctx, home, file.data, page)
    return ok({ name: entry.name, file: file.data })
  } catch (cause) {
    return openFailed(cause)
  }
}
