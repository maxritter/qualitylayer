// The version that a newer one takes the place of. One page goes into its History; a folder stays whole,
// with everything in it and its notes, as an artifact of its own beside the new one.

import { cp, mkdir, readFile, writeFile } from "node:fs/promises"
import { basename, dirname, join, sep } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { canvasPath } from "../artifact/canvas-store.ts"
import { artifactMeta, LASTING_CONFIG, LASTING_NAME_MAX } from "../artifact/format.ts"
import { appearing, taken } from "../artifact/lasting-files.ts"
import { artifactFolder } from "../artifact/store.ts"
import { keptTitle } from "../artifact/store-read.ts"
import { trimEndCharacters } from "../text-boundaries.ts"
import { onForeignPage } from "./foreign.ts"
import type { SharedArtifact } from "./gather.ts"
import { isTextFile, pathKey, travelName } from "./paths.ts"

export type Earlier = { name: string; file: string; title: string }
export type FolderArtifact = SharedArtifact & {
  entry: { folder: { dir: string; pages: string[] } }
}

/** Files that are no part of the page: a key, a database, `.env`, a script it does not load. */
async function ownFiles(dir: string): Promise<string[]> {
  const glob = new Bun.Glob("**/*").scan({ cwd: dir, dot: true, followSymlinks: false })
  const paths = (await Array.fromAsync(glob)).map((path) => path.split(sep).join("/"))
  const all = await Promise.all(
    paths.map(async (path) => {
      const names = isTextFile(path) && travelName(path) !== null
      return { path, bytes: names ? await readFile(join(dir, path)) : new Uint8Array() }
    }),
  )
  const loaded = await onForeignPage("files", all)
  // Where nobody can say what the page loads, everything stays.
  const own = loaded.ok ? loaded.data.left : paths
  return own.filter((path) => path !== LASTING_CONFIG)
}

/** Whether a file and one of `next` cannot stand side by side: one is the folder the other is in. */
function crowdedOut(path: string, next: readonly string[]): boolean {
  const key = pathKey(path)
  return next.some((each) => {
    const other = pathKey(each)
    return other === key || other.startsWith(`${key}/`) || key.startsWith(`${other}/`)
  })
}

/**
 * Where the version that is here goes when a newer one takes its place: one page into its History, a
 * folder whole beside it. History keeps a limited number of versions, so it never holds a folder.
 */
export const earlierGoes = ({ entry }: SharedArtifact): "history" | "copy" =>
  entry.folder === undefined ? "history" : "copy"

/** What `artifact.json` says there: nothing without one, null when it cannot be read and stays as it is. */
export async function configOf(dir: string): Promise<object | null> {
  const path = join(dir, LASTING_CONFIG)
  if (!(await taken(path))) return {}
  try {
    const config = JSON.parse(await readFile(path, "utf8")) as unknown
    return typeof config === "object" && config !== null && !Array.isArray(config) ? config : null
  } catch {
    return null
  }
}

/** The same JSON object with one more field at its end; every byte that was there stays. */
function alsoSays(json: string, field: Record<string, string>): string {
  const end = json.lastIndexOf("}")
  const before = json.slice(0, end).trimEnd()
  const more = JSON.stringify(field).slice(1, -1)
  return `${before}${before.endsWith("{") ? "" : ","}\n  ${more}\n${json.slice(end)}`
}

/** The files that never travel stay with the artifact here, wherever the new version leaves them room. */
export async function keepOwnFiles(from: string, to: string, came: readonly string[]) {
  for (const path of await ownFiles(from)) {
    if (crowdedOut(path, came) || (await taken(join(to, path)))) continue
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

/** What stood beside each page before the new version's notes joined it; null where nothing did. */
export type CanvasesBefore = ReadonlyMap<string, string | null>

async function canvasBefore(ctx: Ctx, path: string, was: CanvasesBefore): Promise<string | null> {
  const known = was.get(path)
  if (known !== undefined) return known
  return (await ctx.fs.exists(path)) ? ctx.fs.readFile(path) : null
}

/** `keeping` hears the name and title of the copy before there is one. */
export type Keeping = {
  was: CanvasesBefore
  keeping: (name: string, title: string) => Promise<void>
}

/** The whole folder as it is now, with its variations and notes, as an artifact beside it. */
export async function keepBeside(
  ctx: Ctx,
  { home, entry }: FolderArtifact,
  { was, keeping }: Keeping,
): Promise<Earlier & { path: string; canvases: string[] }> {
  const { dir, pages } = entry.folder
  const folder = artifactFolder(home)
  const at = ctx.clock.now()
  const name = await freeCopyName(folder, entry.name, at)
  const first = basename(entry.path)
  const html = await readFile(entry.path, "utf8")
  const kept = `before ${day.format(at)}`
  const path = join(folder, name)
  const file = (page: string) => `${dirname(dirname(entry.file))}/${name}/${page}`
  const title = keptTitle(artifactMeta(html, entry.name).title, kept)
  await keeping(name, title)
  const canvases: string[] = []
  await appearing(path, async (staging) => {
    await cp(dir, staging, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true })
    // Its pages stay as the person left them, to the byte: the folder's own file says what it is.
    const config = join(staging, LASTING_CONFIG)
    const says = (await taken(config)) ? await readFile(config, "utf8") : "{}\n"
    if ((await configOf(staging)) !== null) await writeFile(config, alsoSays(says, { kept }))
    for (const page of pages) {
      const text = await canvasBefore(ctx, canvasPath(home, `${dirname(entry.file)}/${page}`), was)
      if (text === null) continue
      const copy = canvasPath(home, file(page))
      await ctx.fs.atomicWrite(copy, text)
      canvases.push(copy)
    }
  })
  return { name, file: file(first), title, path, canvases }
}
