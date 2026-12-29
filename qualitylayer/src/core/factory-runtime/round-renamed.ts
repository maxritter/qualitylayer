// Where the borrowed files of a round's copy name the checkout by its full path: links, a Python
// environment and the starters of installed programs. There the copy's own path takes its place.

import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs"
import { rm, symlink, writeFile } from "node:fs/promises"
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { wholePath } from "./round-command-path.ts"

export type Places = { live: string; copy: string }

/** Null for what cannot be read: gone meanwhile, closed, or a name too long. */
function maybe<T>(look: () => T): T | null {
  try {
    return look()
  } catch {
    return null
  }
}
const targetOf = (path: string) => maybe(() => realpathSync(path))

/** A path in the checkout, also through a link to it, as the copy's; any other as it is. */
function pathIn({ live, copy }: Places, path: string): string {
  if (path.startsWith(`${live}${sep}`)) return join(copy, relative(live, path))
  if (targetOf(path) === live) return copy
  const folder = targetOf(dirname(path)) ?? ""
  const inLive = folder === live || folder.startsWith(`${live}${sep}`)
  return inLive ? join(copy, relative(live, folder), basename(path)) : path
}

function renamed(text: string, places: Places): string {
  const plain = text.replace(wholePath(places.live), () => places.copy)
  return plain.length > 64_000
    ? plain
    : plain.replace(/\/[^\s'":]+/g, (path) => pathIn(places, path))
}

/** Where Python keeps that a project is installed from its own folder (`uv sync`, `pip install -e`). */
const EDITABLE = /\.(?:pth|egg-link)$|^__editable__.*\.py$/
const PROGRAMS = /^(?:bin|Scripts)$/

/** What a folder of the checkout holds: a stamp that changes with any file in it, and what may name it. */
export type Survey = { stamp: string; size: number; folder: boolean; naming: string[] }

/** The App waits for nobody: a large folder is looked through in pieces. */
const PIECE = 2_000

export async function survey(live: string, path: string): Promise<Survey> {
  const hash = new Bun.CryptoHasher("sha256")
  const naming: string[] = []
  const open: { path: string; programs: boolean }[] = [{ path, programs: false }]
  let [size, seen] = [0, 0]
  for (let at = open.pop(); at; at = open.pop()) {
    if (++seen % PIECE === 0) await Bun.sleep(0)
    const full = join(live, at.path)
    const stat = maybe(() => lstatSync(full))
    hash.update(`${at.path}\0${stat?.ino} ${stat?.mode} ${stat?.size} ${stat?.mtimeMs}\n`)
    if (stat?.isDirectory()) {
      const names = maybe(() => readdirSync(full).sort()) ?? []
      // In a Python environment its own files count, and those of its `bin`.
      const programs =
        names.includes("pyvenv.cfg") ||
        basename(full) === ".bin" ||
        (at.programs && PROGRAMS.test(basename(full)))
      for (const name of names) open.push({ path: join(at.path, name), programs })
    } else if (stat?.isSymbolicLink()) naming.push(at.path)
    else if (stat?.isFile()) {
      size += stat.size
      if (at.programs || EDITABLE.test(basename(full))) naming.push(at.path)
    }
  }
  const folder = lstatSync(join(live, path)).isDirectory()
  return { stamp: hash.digest("hex"), size, folder, naming }
}

async function renameLink(places: Places, path: string): Promise<void> {
  const target = join(places.copy, path)
  const text = readlinkSync(target)
  // One that stays in the checkout leads into the copy by itself.
  const to = resolve(dirname(join(places.live, path)), text)
  if (!isAbsolute(text) && to.startsWith(`${places.live}${sep}`)) return
  const now = pathIn(places, to)
  if (now === text) return
  await rm(target)
  await symlink(now, target)
}

const isText = (path: string, bytes: Buffer): boolean =>
  EDITABLE.test(basename(path)) ||
  /^(?:activate|pyvenv\.cfg$)/i.test(basename(path)) ||
  bytes.subarray(0, 2).toString() === "#!"

/** Makes the borrowed entries that name the checkout name the copy. */
export async function renameIn(places: Places, naming: readonly string[]): Promise<void> {
  for (const path of naming) {
    const target = join(places.copy, path)
    const stat = lstatSync(target, { throwIfNoEntry: false })
    if (stat?.isSymbolicLink()) await renameLink(places, path)
    if (!stat?.isFile()) continue
    const bytes = readFileSync(target)
    const text = isText(path, bytes) ? bytes.toString("utf8") : ""
    const now = renamed(text, places)
    if (now === text) continue
    // Never written into: on Linux it may be the person's own file under a second name.
    await rm(target)
    await writeFile(target, now, { mode: stat.mode })
  }
}
