import { randomBytes } from "node:crypto"
import type { Dirent } from "node:fs"
import { lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { err, ok, type Result } from "../../ctx.ts"
import { packPage } from "../../server/artifact-pack.ts"
import {
  ARTIFACT_FILE_MAX_BYTES,
  ARTIFACT_FOLDER_MAX_FILES,
  ARTIFACT_PAGE_NAME,
  LASTING_ARTIFACTS,
  plainRel,
} from "./format.ts"

export const bad = (message: string): Result<never> => err({ code: "bad_args", message })

/** What the writes need of a task. */
export type WriteTask = {
  slug: string
  title: string
  /** `docs/plans/<slug>` in the task's checkout. */
  dir: string
  repoRoot: string
  repoId: string
  runtimeDir: string
}

export const safeRel = plainRel

async function visitArtifactEntry(
  at: string,
  entry: Dirent,
  prefix: string,
  files: string[],
): Promise<string | null> {
  if (entry.name.startsWith(".")) return null
  const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`
  if (entry.isDirectory()) return walkArtifactFiles(join(at, entry.name), rel, files)
  if (!entry.isFile()) return null
  const info = await stat(join(at, entry.name))
  if (info.size > ARTIFACT_FILE_MAX_BYTES)
    return `${rel} is over ${ARTIFACT_FILE_MAX_BYTES / 1024 / 1024} MB`
  files.push(rel)
  return files.length > ARTIFACT_FOLDER_MAX_FILES
    ? `an artifact may hold at most ${ARTIFACT_FOLDER_MAX_FILES} files`
    : null
}

async function walkArtifactFiles(
  at: string,
  prefix: string,
  files: string[],
): Promise<string | null> {
  let entries: Dirent[]
  try {
    entries = await readdir(at, { withFileTypes: true })
  } catch {
    return `${prefix === "" ? "the folder" : prefix} cannot be read`
  }
  for (const entry of entries) {
    const problem = await visitArtifactEntry(at, entry, prefix, files)
    if (problem !== null) return problem
  }
  return null
}

/** The files of an artifact folder (paths from it, sorted): no links, no dot-files, within the caps. */
export async function listFiles(dir: string): Promise<Result<string[]>> {
  const files: string[] = []
  const problem = await walkArtifactFiles(dir, "", files)
  return problem === null ? ok(files.sort((a, b) => a.localeCompare(b))) : bad(problem)
}

export async function copyInto(from: string, to: string, rels: string[]): Promise<void> {
  for (const rel of rels) {
    await mkdir(dirname(join(to, rel)), { recursive: true })
    await writeFile(join(to, rel), await readFile(join(from, rel)))
  }
}

/** Build a folder at `final` from `fill` in a temporary sibling, so it appears whole or not at all. */
export async function appearing(
  final: string,
  fill: (staging: string) => Promise<void>,
): Promise<void> {
  const staging = join(dirname(final), `.ql-${randomBytes(6).toString("hex")}`)
  await mkdir(staging, { recursive: true })
  try {
    await fill(staging)
    await rename(staging, final)
  } catch (cause) {
    await rm(staging, { recursive: true, force: true })
    throw cause
  }
}

export const taken = async (path: string): Promise<boolean> =>
  (await lstat(path).catch(() => null)) !== null

export const failure = (cause: unknown): Result<never> =>
  bad(cause instanceof Error ? cause.message : String(cause))

/** The page's own files: the top-level pages of a folder. */
export async function topPages(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  return entries
    .filter((e) => e.isFile() && ARTIFACT_PAGE_NAME.test(e.name))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b))
}

/** The files a page of an artifact folder uses (read by the packer), with the page itself. */
export async function pageWithFiles(dir: string, page: string): Promise<Result<string[]>> {
  const packed = await packPage(dir, page)
  if (!packed.ok) return packed
  const rels = [page, ...packed.data.files].filter(safeRel)
  return ok([...new Set(rels)].sort((a, b) => a.localeCompare(b)))
}

/** Folders on the way to a new artifact: made when missing, refused when a link. */
export async function ensureFolders(root: string, parts: string[]): Promise<string | null> {
  let at = root
  for (const part of parts) {
    at = join(at, part)
    const info = await lstat(at).catch(() => null)
    if (info === null) await mkdir(at)
    else if (info.isSymbolicLink()) return `${part} is a symbolic link`
    else if (!info.isDirectory()) return `${part} is not a folder`
  }
  return null
}

/** `.qualitylayer/artifacts/.gitignore`: a rule closer to the files beats the project's own. */
export const LASTING_KEEP_ALL = `${LASTING_ARTIFACTS}/.gitignore`

const KEEP_ALL = `# QualityLayer: a lasting artifact keeps its folders (lib/, dist/, build/) even where this
# project ignores such names, so a teammate who pulls it gets the whole artifact. The project's
# rules for files (.env, *.log) still apply.
!*/
node_modules/
`

/**
 * Write `.qualitylayer/artifacts/.gitignore` when it is missing, so git takes every folder of every
 * lasting artifact: a project that ignores `lib/` or `dist/` would otherwise leave such a folder of a
 * artifact out of the commit, and the artifact breaks for whoever pulls it. Only folders come back: the
 * project's rules for files (secrets, logs) still hold inside an artifact. The path when it was written.
 */
export async function keepAllFiles(root: string): Promise<string | null> {
  const path = join(root, ...LASTING_KEEP_ALL.split("/"))
  if (await taken(path)) return null
  await writeFile(path, KEEP_ALL)
  return LASTING_KEEP_ALL
}
