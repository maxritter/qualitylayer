// Looking at a folder that an agent may change at any moment, without following a link of its making.

import { lstatSync, type Stats } from "node:fs"
import { basename, dirname, join } from "node:path"
import type { AnchoredRoot } from "../filesystem/anchored-root.ts"

const MAX_NAMES = 100_000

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
