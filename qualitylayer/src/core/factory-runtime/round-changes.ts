// What an agent changed in its copy of a pull request, read as plain bytes and put into the worktree.
// Everything in the copy is the agent's, and may change while it is read.

import { lstatSync, readlinkSync, type Stats } from "node:fs"
import { chmod, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { GitOptions } from "../../ctx.ts"
import type { AnchoredRoot } from "../filesystem/anchored-root.ts"
import { Refusal } from "./round-forge.ts"

const MAX_FILES = 500
const MAX_BYTES = 2 * 1024 * 1024

export type Git = (args: string[], options?: GitOptions) => Promise<string>

/** Of one pull request: the worktree, the agent's copy, and that copy's folder held open. */
export type Held = { work: string; copy: string; held: AnchoredRoot }

type Change =
  | { path: string; now: "gone" }
  | { path: string; now: "link"; target: string }
  | { path: string; now: "file"; bytes: Uint8Array; mode: number }

/** Entries of a folder as they are, seen through no link on the way to them. */
function entriesOf(root: string): (path: string) => Stats | null {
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
 * A link may climb to the repository's top and go down from there. Climbing again after a name could
 * leave it through another link, and nothing links into git's own folder.
 */
function linkLeaves(path: string, target: string): boolean {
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

const isProgram = ({ mode }: Stats): boolean => (mode & 0o100) !== 0

const sameEntry = (a: Stats, b: Stats | null): boolean =>
  b?.isFile() === true &&
  a.size === b.size &&
  Math.trunc(a.mtimeMs) === Math.trunc(b.mtimeMs) &&
  isProgram(a) === isProgram(b)

type Entry = { path: string; now: Stats; was: Stats | null }

function linkIn({ work, copy }: Held, { path, was }: Entry): Change[] {
  const target = readlinkSync(join(copy, path))
  if (was?.isSymbolicLink() && readlinkSync(join(work, path)) === target) return []
  if (linkLeaves(path, target)) throw new Refusal(`${path} is a link that leaves the repository.`)
  return [{ path, now: "link", target }]
}

/** A file's bytes, read through the copy's folder held open: a link put in its way ends the read. */
async function fileIn({ work, held }: Held, { path, now, was }: Entry): Promise<Change[]> {
  if (!now.isFile()) throw new Refusal(`${path} is not a file.`)
  if (sameEntry(now, was)) return []
  if (now.size > MAX_BYTES) throw new Refusal(`${path} is larger than 2 MB.`)
  const bytes = held.read(path, MAX_BYTES)
  if (bytes === null) throw new Refusal(`${path} changed while it was read.`)
  const change = { path, now: "file" as const, bytes, mode: now.mode & 0o100 ? 0o755 : 0o644 }
  if (!was?.isFile() || isProgram(was) !== isProgram(now)) return [change]
  return (await readFile(join(work, path))).equals(bytes) ? [] : [change]
}

/** What the agent's copy has that the worktree has not. */
export async function changesIn(tree: Held, paths: Iterable<string>): Promise<Change[]> {
  const theirs = entriesOf(tree.copy)
  const ours = entriesOf(tree.work)
  const changes: Change[] = []
  for (const path of paths) {
    if (path.endsWith("/"))
      throw new Refusal(`${path} is a repository of its own; it cannot be pushed.`)
    const now = theirs(path)
    const was = ours(path)
    if (now === null || now.isDirectory()) {
      // A submodule is an empty folder on both sides.
      if (was !== null && !was.isDirectory()) changes.push({ path, now: "gone" })
    } else {
      const read = now.isSymbolicLink() ? linkIn : fileIn
      changes.push(...(await read(tree, { path, now, was })))
    }
    if (changes.length > MAX_FILES) throw new Refusal(`More than ${MAX_FILES} files changed.`)
  }
  return changes
}

/** With filters off, a file kept by Git LFS or encrypted by one would go out as it lies here. */
export async function refuseFiltered(git: Git, changes: readonly Change[]): Promise<void> {
  const names = changes.flatMap(({ path, now }) => (now === "gone" ? [] : [path]))
  if (names.length === 0) return
  const said = (await git(["check-attr", "-z", "filter", "--", ...names])).split("\0")
  const at = said.findIndex((word, i) => i % 3 === 2 && !/^un(?:set|specified)$/.test(word))
  if (at >= 0)
    throw new Refusal(`${said[at - 2]} is stored through a git filter (Git LFS or an encryption).`)
}

/** Puts the changes into the worktree: what goes first, so no write lands behind a link that was there. */
export async function apply(work: string, changes: readonly Change[]): Promise<void> {
  for (const { path } of changes) await rm(join(work, path), { recursive: true, force: true })
  for (const change of changes) {
    if (change.now === "gone") continue
    const at = join(work, change.path)
    await mkdir(dirname(at), { recursive: true })
    if (change.now === "link") await symlink(change.target, at)
    else {
      await writeFile(at, change.bytes, { flag: "wx" })
      await chmod(at, change.mode)
    }
  }
}
