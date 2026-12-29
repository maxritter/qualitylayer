// What an agent changed in its copy of a pull request, read as plain bytes and put into an index of git's
// that no folder belongs to. So a push writes and deletes no file at all, whatever the agent made of its
// copy; everything in there is the agent's, and may change while it is read.

import { readlinkSync, type Stats } from "node:fs"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { GitOptions } from "../../ctx.ts"
import type { AnchoredRoot } from "../filesystem/anchored-root.ts"
import { entriesOf, folderAt, linkLeaves, namesOf, refuseOdd, stampOf } from "./round-entries.ts"
import { Refusal } from "./round-forge.ts"

const MAX_FILES = 500
const MAX_BYTES = 2 * 1024 * 1024
const MAX_ALL = 20 * 1024 * 1024
const LISTING_MS = 30_000
const LINK = "120000"
const SUBMODULE = "160000"

export type Git = (args: string[], options?: GitOptions) => Promise<string>

/** The agent's copy of one commit. */
export type Copy = {
  path: string
  /** Which folder that is (`folderAt`), and the same one held open since before the agent could reach it. */
  folder: string
  held: AnchoredRoot
  /** How each file of the commit looked when the copy was made: one that still does is not read. */
  stamps: ReadonlyMap<string, string>
  /** Folders QualityLayer linked into it, which are no change of the agent's. */
  linked: readonly string[]
  /** A file of QualityLayer's own, through which what is read reaches git. */
  passing: string
}

type Blob = { mode: string; id: string }
type Change = { path: string; blob: Blob | null }

/** What the index holds: the commit the copy was made of. */
async function committed(git: Git): Promise<Map<string, Blob>> {
  const rows = (await git(["ls-files", "--stage", "-z"])).split("\0").filter(Boolean)
  return new Map(
    rows.map((row) => {
      const tab = row.indexOf("\t")
      const [mode = "", id = ""] = row.slice(0, tab).split(" ")
      return [row.slice(tab + 1), { mode, id }]
    }),
  )
}

/** Hands the bytes to git as they lie there; for a file it only puts the line ends as the repository keeps them. */
async function blobOf(
  git: Git,
  { passing }: Copy,
  bytes: string | Uint8Array,
  as: { mode: string; path: string },
): Promise<Blob> {
  await writeFile(passing, bytes, { mode: 0o600 })
  const kept = as.mode === LINK ? "--no-filters" : `--path=${as.path}`
  const id = (await git(["hash-object", "-w", kept, "--", passing])).trim()
  return { mode: as.mode, id }
}

function linkIn(git: Git, copy: Copy, path: string, was: Blob | undefined): Promise<Blob> {
  const target = readlinkSync(join(copy.path, path))
  const as = { mode: LINK, path }
  // One the repository already has stays, wherever it leads.
  return blobOf(git, copy, target, as).then((blob) => {
    if (blob.id !== was?.id && linkLeaves(path, target))
      throw new Refusal(`${path} is a link that leaves the repository.`)
    return blob
  })
}

/** A file's bytes, read through the copy's folder held open: a link put in its way ends the read. */
function fileIn(git: Git, copy: Copy, path: string, now: Stats): Promise<Blob> {
  if (!now.isFile()) throw new Refusal(`${path} is not a file.`)
  if (now.size > MAX_BYTES) throw new Refusal(`${path} is larger than 2 MB.`)
  const bytes = copy.held.read(path, MAX_BYTES)
  if (bytes === null) throw new Refusal(`${path} changed while it was read.`)
  return blobOf(git, copy, bytes, { mode: now.mode & 0o100 ? "100755" : "100644", path })
}

/** The names in the copy that git would add, but for what the repository ignores. */
async function added(git: Git, { path, folder, held, linked }: Copy): Promise<string[]> {
  const inPlace = () => {
    if (folderAt(path) !== folder)
      throw new Refusal("The copy is not where it was put. Check it out again.")
  }
  inPlace()
  refuseOdd(path)
  const ours = linked.map((name) => `--exclude=/${name}`)
  // Listing starts no program, wherever the copy leads; it only names files. What the agent puts in its
  // way after that look ends with the time.
  const listed = await git(
    [`--work-tree=${path}`, "ls-files", "-z", "--others", "--exclude-standard", ...ours],
    { timeoutMs: LISTING_MS },
  )
  inPlace()
  const isThere = namesOf(held)
  return listed.split("\0").filter((name) => name !== "" && isThere(name.replace(/\/$/, "")))
}

/** One path as it is now, against what the commit has there; null when nothing changed. */
async function changeAt(
  git: Git,
  copy: Copy,
  { path, was, now }: { path: string; was: Blob | undefined; now: Stats | null },
): Promise<Change | null> {
  if (path.endsWith("/"))
    throw new Refusal(`${path} is a repository of its own; it cannot be pushed.`)
  if (now === null || now.isDirectory())
    // A submodule is an empty folder, or none.
    return was && was.mode !== SUBMODULE ? { path, blob: null } : null
  if (stampOf(now) === copy.stamps.get(path)) return null
  const read = now.isSymbolicLink() ? linkIn(git, copy, path, was) : fileIn(git, copy, path, now)
  const blob = await read
  return blob.id === was?.id && blob.mode === was.mode ? null : { path, blob }
}

const isAsCopied = ({ stamps }: Copy, path: string, now: Stats | null): boolean =>
  stamps.get(path) === (now ? stampOf(now) : undefined)

/** What the agent's copy has that its commit has not. */
export async function changesIn(git: Git, copy: Copy): Promise<Change[]> {
  const commit = await committed(git)
  const entry = entriesOf(copy.path)
  const changes: Change[] = []
  let [files, bytes] = [0, 0]
  for (const path of new Set([...commit.keys(), ...(await added(git, copy))])) {
    const now = entry(path)
    // Written again, a file is read again, also when it says the same.
    if (!path.endsWith("/") && !now?.isDirectory() && !isAsCopied(copy, path, now)) {
      bytes += now?.size ?? 0
      if (++files > MAX_FILES) throw new Refusal(`More than ${MAX_FILES} files changed.`)
      if (bytes > MAX_ALL) throw new Refusal("The changed files are larger than 20 MB together.")
    }
    const change = await changeAt(git, copy, { path, was: commit.get(path), now })
    if (change) changes.push(change)
  }
  return changes
}

/** With filters off, a file kept by Git LFS or encrypted by one would go out as it lies here. */
export async function refuseFiltered(git: Git, changes: readonly Change[]): Promise<void> {
  const names = changes.flatMap(({ path, blob }) => (blob === null ? [] : [path]))
  if (names.length === 0) return
  const said = (await git(["check-attr", "-z", "filter", "--", ...names])).split("\0")
  const at = said.findIndex((word, i) => i % 3 === 2 && !/^un(?:set|specified)$/.test(word))
  if (at >= 0)
    throw new Refusal(`${said[at - 2]} is stored through a git filter (Git LFS or an encryption).`)
}

/** Puts the changes into the index: what is gone first, as a folder may stand where a link was. */
export async function apply(git: Git, changes: readonly Change[]): Promise<void> {
  const gone = changes.flatMap(({ path, blob }) => (blob === null ? [path] : []))
  if (gone.length > 0) await git(["update-index", "--force-remove", "--", ...gone])
  const put = changes.flatMap(({ path, blob }) =>
    blob === null ? [] : ["--cacheinfo", `${blob.mode},${blob.id},${path}`],
  )
  if (put.length > 0) await git(["update-index", "--add", "--replace", ...put])
}
