// The version that a newer one takes the place of. History holds pages; a folder with anything else in
// it (styles, scripts, pictures, a design's files) stays whole as an artifact of its own beside it.

import { cp, mkdir, readFile, writeFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { packFolderPage } from "../../server/artifact-pack.ts"
import { artifactMeta, LASTING_CONFIG, LASTING_NAME_MAX, withTitle } from "../artifact/format.ts"
import { appearing, listFiles, taken } from "../artifact/lasting-files.ts"
import { artifactFolder } from "../artifact/store.ts"
import { rememberRevision } from "../artifact/workspace-history.ts"
import { trimEndCharacters } from "../text-boundaries.ts"
import type { SharedArtifact } from "./gather.ts"
import { canvasPath } from "./gather-canvas.ts"
import type { OpenedPage } from "./open-artifact.ts"
import { sharedPath } from "./paths.ts"

export type Earlier = { name: string; file: string; title: string }
export type FolderArtifact = SharedArtifact & {
  entry: { folder: { dir: string; pages: string[] } }
}

async function filesOf(dir: string): Promise<string[]> {
  const listed = await listFiles(dir)
  if (!listed.ok) throw new Error(listed.error.message)
  return listed.data
}

/** Whether History can bring all of it back: pages only, and each one still there to look it up on. */
export async function historyHolds(
  { entry: { folder } }: SharedArtifact,
  files: OpenedPage["files"],
): Promise<boolean> {
  if (!folder) return true
  const next = new Set(files.map(({ path }) => path))
  const theirs = (await filesOf(folder.dir)).filter(sharedPath)
  return theirs.every((path) => folder.pages.includes(path) && next.has(path))
}

/** Where the version that is here goes when a newer one with `files` takes its place. */
export const earlierGoes = async (
  artifact: SharedArtifact,
  files: OpenedPage["files"],
): Promise<"history" | "copy"> =>
  (await historyHolds(artifact, files).catch(() => false)) ? "history" : "copy"

export async function rememberPages(ctx: Ctx, { home, entry }: FolderArtifact): Promise<void> {
  for (const page of entry.folder.pages) {
    const packed = await packFolderPage(entry.folder.dir, page)
    if (!packed.ok) throw new Error(packed.error.message)
    const file = `${dirname(entry.file)}/${page}`
    await rememberRevision({ ctx, home, file, html: packed.data.html, action: "saved" })
  }
}

/** Files that never travel with a page (a key, a database, `.env`) stay with the artifact here. */
export async function keepOwnFiles(from: string, to: string): Promise<void> {
  const files = await Array.fromAsync(
    new Bun.Glob("**/*").scan({ cwd: from, dot: true, followSymlinks: false }),
  )
  for (const path of files.map((each) => each.replaceAll("\\", "/"))) {
    if (sharedPath(path) || path === LASTING_CONFIG || (await taken(join(to, path)))) continue
    await mkdir(dirname(join(to, path)), { recursive: true })
    await cp(join(from, path), join(to, path), { preserveTimestamps: true })
  }
}

const day = new Intl.DateTimeFormat("en-GB", { dateStyle: "long" })

async function freeCopyName(folder: string, name: string, at: number): Promise<string> {
  const date = new Date(at).toLocaleDateString("sv-SE")
  const base = `${trimEndCharacters(name.slice(0, LASTING_NAME_MAX - 22), "-")}-before-${date}`
  for (let count = 1; ; count++) {
    const free = count === 1 ? base : `${base}-${count}`
    if (!(await taken(join(folder, free))) && !(await taken(join(folder, `${free}.html`))))
      return free
  }
}

/** The whole folder as it is now, with its variations and notes, as an artifact beside it. */
export async function keepBeside(
  ctx: Ctx,
  { home, entry }: FolderArtifact,
): Promise<Earlier & { path: string; canvases: string[] }> {
  const { dir, pages } = entry.folder
  const folder = artifactFolder(home)
  const at = ctx.clock.now()
  const name = await freeCopyName(folder, entry.name, at)
  const first = basename(entry.path)
  const html = await readFile(entry.path, "utf8")
  const title = `${artifactMeta(html, entry.name).title}, before ${day.format(at)}`
  const path = join(folder, name)
  const file = (page: string) => `${dirname(dirname(entry.file))}/${name}/${page}`
  const canvases: string[] = []
  await appearing(path, async (staging) => {
    await cp(dir, staging, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true })
    await writeFile(join(staging, first), withTitle(html, title))
    for (const page of pages) {
      const canvas = canvasPath(home, `${dirname(entry.file)}/${page}`)
      if (!(await ctx.fs.exists(canvas))) continue
      const copy = canvasPath(home, file(page))
      await ctx.fs.atomicWrite(copy, await ctx.fs.readFile(canvas))
      canvases.push(copy)
    }
  })
  return { name, file: file(first), title, path, canvases }
}
