// Looking at a folder that an agent may change at any moment, without following a link of its making.

import { lstatSync, readdirSync, type Stats } from "node:fs"
import { basename, dirname, join } from "node:path"
import type { AnchoredRoot } from "../filesystem/anchored-root.ts"
import { Refusal } from "./round-forge.ts"

const MAX_NAMES = 300_000
/** The largest list of ignored files git is given to read. */
const MAX_IGNORE = 1024 * 1024

export const stampOf = ({ ino, size, mode, mtimeMs, ctimeMs }: Stats): string =>
  [ino, size, mode, mtimeMs, ctimeMs].join(" ")

/** The folder that stands at a path itself; a link to one is another. */
export function folderAt(path: string): string {
  const now = lstatSync(path, { throwIfNoEntry: false })
  return now?.isDirectory() ? `${now.dev} ${now.ino}` : ""
}

/** Entries of a folder as they are, seen through no link on the way to them. */
export function entriesOf(root: string): (path: string) => Stats | null {
  const folders = new Map<string, boolean>([[".", true]])
  const look = (path: string) => lstatSync(join(root, path), { throwIfNoEntry: false }) ?? null
  const isFolder = (path: string): boolean => {
    const known = folders.get(path)
    if (known !== undefined) return known
    const is = isFolder(dirname(path)) && look(path)?.isDirectory() === true
    folders.set(path, is)
    return is
  }
  return (path) => (isFolder(dirname(path)) ? look(path) : null)
}

/**
 * Refuses what git must not meet when it lists the folder: it opens `.gitignore` and `.git` wherever they
 * are, and waits for the other end of a pipe for good. Its own `.git` at the top is not looked into.
 */
export function refuseOdd(root: string): void {
  const folders = [""]
  let names = 0
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop())
    for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
      if (++names > MAX_NAMES) throw new Refusal(`The copy has more than ${MAX_NAMES} files.`)
      const path = join(folder, entry.name)
      if (path === ".git") continue
      if (entry.isDirectory()) folders.push(path)
      else if (!entry.isFile() && !entry.isSymbolicLink())
        throw new Refusal(`${path} is not a file, folder or link. Remove it.`)
      else if (entry.name === ".gitignore" && lstatSync(join(root, path)).size > MAX_IGNORE)
        throw new Refusal(`${path} is larger than 1 MB.`)
    }
}

/** Whether the folder held open has the name, so nothing listed through a link in its place is named. */
export function namesOf(held: AnchoredRoot): (path: string) => boolean {
  const folders = new Map<string, Set<string>>()
  return (path) => {
    const parent = dirname(path) === "." ? "" : dirname(path)
    const names =
      folders.get(parent) ??
      new Set((held.entries(parent, MAX_NAMES) ?? []).map(({ name }) => name))
    folders.set(parent, names)
    return names.has(basename(path))
  }
}

/**
 * A link may climb to the repository's top and go down from there. Climbing again after a name could
 * leave it through another link, and nothing links into git's own folder.
 */
export function linkLeaves(path: string, target: string): boolean {
  const steps = target.split("/").filter((step) => step !== "" && step !== ".")
  const climbs = steps.findIndex((step) => step !== "..")
  const down = climbs < 0 ? [] : steps.slice(climbs)
  return (
    target.startsWith("/") ||
    target.includes("\\") ||
    (climbs < 0 ? steps.length : climbs) > path.split("/").length - 1 ||
    down.some((step) => step === ".." || step.toLowerCase() === ".git")
  )
}
