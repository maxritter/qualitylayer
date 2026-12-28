// What files hold, named as git stores them: in the checkout now, in a commit, and at an approval. An
// approval keeps these names (approved-change.ts), so any later reading can be compared with it.

import { lstat, readdir, readlink } from "node:fs/promises"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { gitRows, literal } from "./change-paths.ts"
import { personGit } from "./person-git.ts"

/**
 * A file as git stores it, "<mode> <object>"; null for a deleted file, "" for one git cannot name (a
 * folder). The object alone in a record of an earlier version.
 */
export type Content = string | null

/** Stands for what a file held where no record says it: no file holds it, so the person looks again. */
export const UNKNOWN: Content = "unknown"

/** Files with what each holds. */
export type Contents = Record<string, Content>

/** The object of a file's content, without its mode. */
export const objectOf = (content: string): string => content.split(" ").at(-1) ?? ""

/** Whether two readings name the same file: by mode and object, or the object where one has no mode. */
export function sameContent(a: Content | undefined, b: Content | undefined): boolean {
  if (typeof a !== "string" || typeof b !== "string" || (a.includes(" ") && b.includes(" ")))
    return a === b
  return objectOf(a) === objectOf(b)
}

const HASH_BATCH = 200

type Hashed = { code: number }

/**
 * Names bytes, and keeps them in the repository's object store when asked to. An agent's sandbox may
 * not let its commands write there: then the names alone still say what was approved.
 */
async function named<T extends Hashed>(
  store: boolean,
  hash: (flags: string[]) => Promise<T>,
): Promise<T> {
  const kept = await hash(store ? ["-w"] : [])
  return store && kept.code !== 0 ? hash([]) : kept
}

async function linkContent(ctx: Ctx, cwd: string, path: string, store: boolean): Promise<string> {
  const target = await readlink(join(cwd, path))
  const run = await named(store, (flags) =>
    personGit(ctx, cwd, ["hash-object", ...flags, "--stdin"], { input: target }),
  )
  return run.code === 0 ? `120000 ${run.out.trim()}` : ""
}

/** What this checkout's disk does not keep, as git found it out: modes and links on Windows, case on a Mac. */
export async function diskOf(ctx: Ctx, cwd: string) {
  const args = ["config", "--type=bool", "--get-regexp", "^core\\.(filemode|symlinks|ignorecase)$"]
  const said = (await ctx.git.run(cwd, args, { fresh: true })).stdout.split("\n")
  const last = (name: string) => said.findLast((row) => row.startsWith(`core.${name} `))
  return {
    modes: last("filemode") !== "core.filemode false",
    links: last("symlinks") !== "core.symlinks false",
    case: last("ignorecase") !== "core.ignorecase true",
  }
}

/** The mode git's index has for each of these files; one it does not track is left out. */
async function trackedModes(ctx: Ctx, cwd: string, paths: string[]): Promise<Map<string, string>> {
  const rows = await gitRows(ctx, cwd, ["ls-files", "--stage", "-z", "--", ...literal(paths)])
  return new Map(
    (rows ?? []).map((row) => {
      const [meta = "", path = ""] = row.split("\t")
      return [path, meta.split(" ")[0] ?? ""] as const
    }),
  )
}

/** Whether the disk has this path only under another spelling: `calc.py` where `Calc.py` stands. */
async function spelledOtherwise(cwd: string, path: string, read: Map<string, string[]>) {
  let folder = cwd
  for (const part of path.split("/")) {
    const names =
      read.get(folder) ?? (await readdir(folder).catch(() => [])).map((name) => name.normalize())
    read.set(folder, names)
    const wanted = part.normalize()
    if (!names.includes(wanted))
      return names.some((name) => name.toLowerCase() === wanted.toLowerCase())
    folder = join(folder, part)
  }
  return false
}

/**
 * Whether the path is the old side of a rename that only changes case: the disk answers for it with
 * the new file. `folders` keeps the names read so far.
 */
async function renamedByCase(
  ctx: Ctx,
  cwd: string,
  path: string,
  folders: Map<string, string[]>,
): Promise<boolean> {
  if (!(await spelledOtherwise(cwd, path, folders))) return false
  return (await trackedModes(ctx, cwd, [path])).size === 0
}

/** The names of these regular files; `modes` is what the disk says of them, null where it keeps none. */
async function regularContents(
  ctx: Ctx,
  cwd: string,
  batch: string[],
  { modes, links, store }: { modes: Map<string, string> | null; links: boolean; store: boolean },
): Promise<Contents> {
  // Where the disk keeps no modes, git's index does, and a new file has none set.
  const known = modes ?? (await trackedModes(ctx, cwd, batch))
  const run = await named(store, (flags) =>
    ctx.git.run(cwd, ["hash-object", ...flags, "--", ...batch], { fresh: true }),
  )
  const ids = run.code === 0 ? run.stdout.split("\n") : []
  const held: Contents = {}
  for (const [i, path] of batch.entries()) {
    const id = ids[i]?.trim() ?? ""
    const mode = known.get(path) ?? ""
    const kept = mode === "100755" || (mode === "120000" && !links)
    held[path] = id === "" ? "" : `${kept ? mode : "100644"} ${id}`
  }
  return held
}

/**
 * What these files hold in the checkout now, named as git would store them. `store` keeps the bytes
 * in the repository's object store too, so what changes later can be shown against them.
 */
export async function contentsNow(
  ctx: Ctx,
  cwd: string,
  paths: string[],
  store = false,
): Promise<Contents> {
  const open: Contents = {}
  const regular: string[] = []
  const modes = new Map<string, string>()
  const disk = await diskOf(ctx, cwd)
  const folders = new Map<string, string[]>()
  for (const path of paths) {
    const info = await lstat(join(cwd, path)).catch(() => null)
    if (info === null || (!disk.case && (await renamedByCase(ctx, cwd, path, folders))))
      open[path] = null
    else if (info.isFile()) {
      regular.push(path)
      modes.set(path, (info.mode & 0o100) === 0 ? "100644" : "100755")
    } else open[path] = info.isSymbolicLink() ? await linkContent(ctx, cwd, path, store) : ""
  }
  const known = { modes: disk.modes ? modes : null, links: disk.links, store }
  for (let at = 0; at < regular.length; at += HASH_BATCH)
    Object.assign(open, await regularContents(ctx, cwd, regular.slice(at, at + HASH_BATCH), known))
  return open
}

/** The approved files that hold something else in this reading. */
export const differing = (now: Contents, open: Contents): string[] =>
  Object.keys(open).filter((path) => !sameContent(now[path], open[path]))

/** The approved files that hold something else in the checkout now than when they were approved. */
export async function changedSince(ctx: Ctx, cwd: string, open: Contents): Promise<string[]> {
  return differing(await contentsNow(ctx, cwd, Object.keys(open)), open)
}

async function contentsIn(ctx: Ctx, cwd: string, commit: string, paths: string[]) {
  const rows = await gitRows(ctx, cwd, ["ls-tree", "-z", "--full-tree", commit, "--", ...paths])
  if (rows === null) return null
  return new Map(
    rows.map((row) => {
      const [meta = "", path = ""] = row.split("\t")
      const [mode = "", , object = ""] = meta.split(" ")
      return [path, `${mode} ${object}`] as const
    }),
  )
}

/** The open files `commit` does not hold as approved; null when git cannot say. */
export async function missingIn(
  ctx: Ctx,
  cwd: string,
  commit: string,
  open: Contents,
): Promise<string[] | null> {
  const paths = Object.keys(open)
  if (paths.length === 0) return []
  const held = await contentsIn(ctx, cwd, commit, paths)
  if (held === null) return null
  return paths.filter((path) => {
    const wanted = open[path]
    const found = held.get(path)
    if (wanted === null) return found !== undefined
    return wanted === "" ? found === undefined : !sameContent(found, wanted)
  })
}
