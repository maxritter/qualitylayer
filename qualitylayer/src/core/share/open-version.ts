// A later version of a page that is here already takes its place, whole or not at all. What was here
// before is never lost: it goes into the artifact's history, or stays beside it as an artifact.

import { randomBytes } from "node:crypto"
import { readFile, rename, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { DESIGN_ENTRY, LASTING_CONFIG } from "../artifact/format.ts"
import { appearing, taken } from "../artifact/lasting-files.ts"
import { pageLock } from "../artifact/page-lock.ts"
import { mutateArtifact, safeArtifactPath, sourceRevision } from "../artifact/workspace.ts"
import { withWorkspace } from "../artifact/workspace-lock.ts"
import {
  configOf,
  type Earlier,
  type FolderArtifact,
  type Keeping,
  keepBeside,
  keepOwnFiles,
} from "./earlier.ts"
import type { SharedArtifact } from "./gather.ts"
import {
  configText,
  describedPage,
  entryOf,
  type OpenedPage,
  openFailed,
  writeFiles,
} from "./open-artifact.ts"
import { withBeside } from "./open-beside.ts"
import { neutralName } from "./paths.ts"
import { shareRefused } from "./refusal.ts"

/** `earlier`: where the folder before is; one page went into its History. */
export type Replaced = { name: string; file: string; earlier?: Earlier }

const asCopy = (why: string) =>
  shareRefused("refused", `${why} Open it as a separate copy instead.`)

/** What the folder's own file said goes on, but not that it was kept as an earlier version. */
async function configHere(dir: string): Promise<object> {
  const { kept: _, ...config } = ((await configOf(dir)) ?? {}) as { kept?: unknown }
  return config
}

/** The new folder takes the old one's name; when it cannot, the old one has it again. */
async function swap(staged: string, dir: string): Promise<void> {
  const aside = join(dirname(dir), `.ql-${randomBytes(6).toString("hex")}`)
  await rename(dir, aside)
  try {
    await rename(staged, dir)
  } catch (cause) {
    await rename(aside, dir)
    throw cause
  }
  // What it held is kept already; a file that is open somewhere must not undo the new version.
  await rm(aside, { recursive: true, force: true }).catch(() => {})
}

/** Everything is ready beside the folder before the folder itself is touched. */
async function replaceReady(
  ctx: Ctx,
  artifact: FolderArtifact,
  page: OpenedPage,
  { was, keeping }: Keeping,
): Promise<Earlier> {
  const { dir } = artifact.entry.folder
  const staged = join(dirname(dir), `.ql-${randomBytes(6).toString("hex")}`)
  let kept: Awaited<ReturnType<typeof keepBeside>> | undefined
  try {
    await appearing(staged, async (staging) => {
      await writeFiles(staging, page)
      await writeFile(join(staging, LASTING_CONFIG), configText(page, await configHere(dir)))
      const came = page.files.map(({ path }) => path)
      await keepOwnFiles(dir, staging, came)
    })
    kept = await keepBeside(ctx, artifact, { was, keeping })
    await swap(staged, dir)
    return { name: kept.name, file: kept.file, title: kept.title }
  } catch (cause) {
    for (const path of [staged, ...(kept ? [kept.path, ...kept.canvases] : [])])
      await rm(path, { recursive: true, force: true })
    throw cause
  }
}

async function replaceFolder(
  ctx: Ctx,
  artifact: FolderArtifact,
  page: OpenedPage,
  keep: Keeping,
): Promise<Result<Replaced>> {
  const { home, entry } = artifact
  const { dir } = entry.folder
  return withWorkspace(ctx, home, async () => {
    for (const path of ["", ...page.files.map((file) => file.path)])
      await safeArtifactPath(ctx, dirname(dir), join(dir, path))
    const earlier = await replaceReady(ctx, artifact, page, keep)
    const file = `${dirname(entry.file)}/${entryOf(page)}`
    return ok({ name: entry.name, file, earlier })
  })
}

async function replacePage(
  ctx: Ctx,
  { home, entry }: SharedArtifact,
  page: OpenedPage,
): Promise<Result<Replaced>> {
  const written = await mutateArtifact(ctx, home, entry.file, {
    action: "write",
    expected: sourceRevision(await readFile(entry.path, "utf8")),
    html: describedPage(page),
  })
  return written.ok ? ok({ name: entry.name, file: written.data.file }) : written
}

const isFolder = (artifact: SharedArtifact): artifact is FolderArtifact =>
  artifact.entry.folder !== undefined

/** A folder a test runner looks into for its name takes no page of someone else's, whoever named it. */
export const isTestFolder = ({ entry }: SharedArtifact): boolean =>
  entry.folder !== undefined && neutralName(entry.name) !== entry.name

/** Whether the files that came can stand where the ones here do. */
export async function sameLayout(
  { entry: { folder } }: SharedArtifact,
  { shape }: Pick<OpenedPage, "shape">,
): Promise<boolean> {
  if (folder === undefined) return shape === "page"
  if (shape === "page") return false
  return (await taken(join(folder.dir, DESIGN_ENTRY))) === (shape === "design")
}

/** Why one of its pages is not written any more: an approved Plan shows it, or its task is closed. */
export async function lockOf(ctx: Ctx, { home, entry }: SharedArtifact): Promise<string | null> {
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
  keeping: Keeping["keeping"] = async () => {},
): Promise<Result<Replaced>> {
  const { home, entry } = artifact
  const locked = await lockOf(ctx, artifact)
  if (locked !== null) return err({ code: "bad_args", message: locked })
  if (!(await sameLayout(artifact, page))) return asCopy("This version is laid out differently.")
  const file = entry.folder ? `${dirname(entry.file)}/${entryOf(page)}` : entry.file
  try {
    return await withBeside(ctx, home, { file, page }, (was) =>
      isFolder(artifact)
        ? replaceFolder(ctx, artifact, page, { was, keeping })
        : replacePage(ctx, artifact, page),
    )
  } catch (cause) {
    return openFailed(cause)
  }
}
