// A stop's page on disk: `artifacts/page-<stop>.html`, or the folder `artifacts/page-<stop>/` with
// its files beside `index.html`. Missing, empty or broken is never an error: the stop shows its plain
// document instead, and `broken` says why the App could not show the page.

import { createHash } from "node:crypto"
import { basename, dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { packFolderPage } from "../../server/artifact-pack.ts"
import { withoutNotice } from "../../workflow/notice.ts"
import {
  ARTIFACT_FILE_MAX_BYTES,
  ARTIFACT_FOLDER_MAX_FILES,
  TASK_ARTIFACTS,
} from "../artifact/format.ts"
import { safeArtifactPath } from "../artifact/workspace.ts"
import type { Task } from "../task/store.ts"
import { drawsNothing } from "./empty-page.ts"
import { seenFile } from "./file-digest.ts"
import { stopPageName } from "./names.ts"

export type StopPageFile = {
  name: string
  /** The page from the task's folder. */
  file: string
  path: string
  /** Its digest: the page's bytes, and in a folder every file beside it. */
  digest: string
  drawnAt: number
  folder: boolean
}

type At = Pick<Task, "dir">

async function folderFiles(ctx: Ctx, dir: string, under = ""): Promise<string[]> {
  const files: string[] = []
  for (const entry of await ctx.fs.entries(join(dir, under))) {
    if (entry.name.startsWith(".")) continue
    const rel = under === "" ? entry.name : `${under}/${entry.name}`
    if (entry.kind === "directory") files.push(...(await folderFiles(ctx, dir, rel)))
    else if (entry.kind === "file") files.push(rel)
    if (files.length > ARTIFACT_FOLDER_MAX_FILES) throw new Error("Its folder holds too many files")
  }
  return files
}

async function readFolder(ctx: Ctx, dir: string): Promise<{ digest: string; drawnAt: number }> {
  const files = (await folderFiles(ctx, dir)).sort((a, b) => (a < b ? -1 : 1))
  const seen: [string, string][] = []
  let drawnAt = 0
  for (const rel of files) {
    const file = await seenFile(ctx, join(dir, rel))
    if (file === null) continue
    seen.push([rel, file.digest])
    drawnAt = Math.max(drawnAt, file.mtimeMs)
  }
  return { digest: createHash("sha256").update(JSON.stringify(seen)).digest("hex"), drawnAt }
}

export type StopPageLook = {
  /** The page a stop shows; null while there is none. */
  page: StopPageFile | null
  /** The page's file when it is there, also one that cannot be shown. */
  file?: string
  /** A page that is there and cannot be shown, with the reason. */
  broken?: { file: string; why: string }
}

/** What is wrong with a version of a page: `empty` is the untouched start, no page yet. */
type Fault = { empty: true } | { why: string }

/** By digest: a version is read and packed once, however often its stop is looked at. */
const faults = new Map<string, Fault | null>()
const FAULTS_KEPT = 500

async function faultOf(ctx: Ctx, page: StopPageFile): Promise<Fault | null> {
  const known = faults.get(page.digest)
  if (known !== undefined) return known
  let fault: Fault | null = null
  if (drawsNothing(withoutNotice(await ctx.fs.readFile(page.path)))) fault = { empty: true }
  else if (page.folder) {
    const packed = await packFolderPage(dirname(page.path), basename(page.path))
    if (!packed.ok) fault = { why: packed.error.message }
  }
  faults.set(page.digest, fault)
  if (faults.size > FAULTS_KEPT) faults.delete(faults.keys().next().value as string)
  return fault
}

async function readPage(
  ctx: Ctx,
  task: At,
  at: { name: string; file: string; path: string },
): Promise<StopPageFile | null> {
  if (ctx.fs.lstat) await safeArtifactPath(ctx, task.dir, at.path)
  const seen = await seenFile(ctx, at.path)
  if (seen === null || (seen.size === 0 && ctx.fs.stat !== undefined)) return null
  if (seen.size > ARTIFACT_FILE_MAX_BYTES)
    throw new Error(`It is larger than ${ARTIFACT_FILE_MAX_BYTES / 1024 / 1024} MiB`)
  const folder = at.file.endsWith("/index.html")
  const whole = folder
    ? await readFolder(ctx, dirname(at.path))
    : { digest: seen.digest, drawnAt: seen.mtimeMs }
  return { ...at, folder, ...whole }
}

/** The page of `stop` as it is on disk, or why the one there cannot be shown. */
export async function lookAtStopPage(ctx: Ctx, task: At, stop: string): Promise<StopPageLook> {
  const name = stopPageName(stop)
  for (const file of [`${TASK_ARTIFACTS}/${name}.html`, `${TASK_ARTIFACTS}/${name}/index.html`]) {
    const path = join(task.dir, file)
    try {
      if (!(await ctx.fs.exists(path))) continue
      const page = await readPage(ctx, task, { name, file, path })
      const fault = page === null ? null : await faultOf(ctx, page)
      if (fault === null) return { page, file }
      return { page: null, file, ...("why" in fault ? { broken: { file, why: fault.why } } : {}) }
    } catch (cause) {
      const why = cause instanceof Error ? cause.message : String(cause)
      return { page: null, file, broken: { file, why } }
    }
  }
  return { page: null }
}

/** The page of `stop` as it is on disk; null while there is none that can be shown. */
export const readStopPage = async (
  ctx: Ctx,
  task: At,
  stop: string,
): Promise<StopPageFile | null> => (await lookAtStopPage(ctx, task, stop)).page

/** The page in one file, its folder's scripts, styles and pictures inside. */
export async function packed(ctx: Ctx, page: StopPageFile): Promise<string | null> {
  if (!page.folder) return withoutNotice(await ctx.fs.readFile(page.path))
  const whole = await packFolderPage(dirname(page.path), basename(page.path))
  return whole.ok ? whole.data.html : null
}
