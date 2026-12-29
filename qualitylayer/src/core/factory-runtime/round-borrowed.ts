// What a round's copy of the repository borrows from the checkout, because Git does not track it: `.env`,
// installed packages, build folders. They are copied when a round starts and stay as they are to its end,
// so nothing the commands load lies in the checkout, whatever is checked out there meanwhile.

import { existsSync, lstatSync } from "node:fs"
import { readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join, resolve, sep } from "node:path"
import { linkInside } from "./paths.ts"
import { type Allowance, cheapCopy, PLAIN_MAX, removeTree } from "./round-cheap-copy.ts"
import { renameIn, survey } from "./round-renamed.ts"

/** Runs git; `input` is what it reads. */
export type RunGit = (args: string[], input?: string) => Promise<string>
/** The checkout and the copy, with git in each, and the file that says what the copy has borrowed. */
type Between = { live: string; copy: string; liveGit: RunGit; copyGit: RunGit; list: string }

const names = (text: string) => text.split("\0").filter(Boolean)
const entry = (path: string) => lstatSync(path, { throwIfNoEntry: false })
const plain = (path: string) => path.replace(/\/$/, "")

/** Written beside every source file, and worth nothing to a copy of it. */
const LEFTOVER = /(?:^|\/)(?:__pycache__\/?|\.DS_Store)$/

/** Whether a link of the copy's own stands on the way to it: then nothing can be put there. */
const behindLink = (copy: string, path: string): boolean => {
  const parent = dirname(path)
  return parent !== "." && linkInside(copy, parent) !== null
}

type Borrowed = Record<string, string>
/** Each borrowed path with the stamp it was taken at; none when that was never finished. */
const readList = async (list: string): Promise<Borrowed> =>
  JSON.parse(await readFile(list, "utf8").catch(() => "{}")) as Borrowed

/**
 * What the checkout has ignored and the copy ignores too. Throws where the branch checked out now tracks
 * such a file: that `.env` or `node_modules` is its author's, not the person's.
 */
async function ignoredIn({ copy, liveGit, copyGit, list }: Between): Promise<string[]> {
  const had = await readList(list)
  const isBorrowed = (path: string): boolean =>
    Object.hasOwn(had, path) || (path !== "." && isBorrowed(dirname(path)))
  const staged = names(await liveGit(["ls-files", "--stage", "-z"]))
  // A link or a submodule may stand where a folder is ignored.
  const tracked = staged.flatMap((line) => {
    const path = line.slice(line.indexOf("\t") + 1)
    // What the copy has too is frozen in it, but for what it borrowed.
    const frozen = entry(join(copy, path)) !== undefined && !isBorrowed(path)
    if (behindLink(copy, path) || frozen) return []
    return /^(?:120000|160000) /.test(line) ? `${path}/` : path
  })
  const loose = names(
    await liveGit([
      ...["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"],
    ]),
  ).filter((path) => !LEFTOVER.test(path))
  const asked = [...tracked, ...loose].map((path) => `${path}\0`).join("")
  const ignored = names(await copyGit(["check-ignore", "-z", "--stdin"], asked))
  const theirs = new Set(tracked)
  const foreign = ignored.find((path) => theirs.has(path))
  if (foreign !== undefined)
    throw new Error(
      `The branch checked out now brings its own ${plain(foreign)}, which the commands would use in place of yours. They run again on another branch, or once you switch the trigger on anew.`,
    )
  return ignored.map(plain)
}

/** Removes what commands left in the copy, but not what it borrowed. */
export async function dropLeftBehind(copy: string, git: RunGit, list: string): Promise<void> {
  const borrowed = await readList(list)
  for (const path of names(await git(["ls-files", "--others", "--directory", "-z"])).map(plain))
    if (!Object.hasOwn(borrowed, path)) await removeTree(join(copy, path))
}

/** Where the checkout stands, with git's own record of every move: one there and back shows too. */
async function standing({ live, liveGit }: Between): Promise<string> {
  const log = resolve(live, (await liveGit(["rev-parse", "--git-path", "logs/HEAD"])).trim())
  const stat = entry(log)
  const head = await liveGit(["rev-parse", "HEAD"]).catch(() => "")
  return `${head} ${stat?.size} ${stat?.mtimeMs}`
}

/**
 * The entries that can be put into the copy: real files and folders, in a folder it has. The copy itself
 * lies in one of them where the home folder is the checkout.
 */
async function wanted(between: Between) {
  const { live, copy } = between
  const found: { path: string; seen: Awaited<ReturnType<typeof survey>> }[] = []
  const paths = await ignoredIn(between)
  const all = new Set(paths)
  const within = (path: string): boolean => path !== "." && (all.has(path) || within(dirname(path)))
  for (const path of paths) {
    const real = entry(join(live, path))
    const fits = entry(dirname(join(copy, path)))?.isDirectory() && !behindLink(copy, path)
    const holdsCopy = copy.startsWith(`${join(live, path)}${sep}`)
    if (!fits || holdsCopy || within(dirname(path)) || !(real?.isDirectory() || real?.isFile()))
      continue
    found.push({ path, seen: await survey(live, path) })
  }
  return found
}

/** Takes what changed since the last time; false when the checkout moved meanwhile. */
async function take(between: Between): Promise<boolean> {
  const { live, copy, list } = between
  const before = await standing(between)
  const found = await wanted(between)
  const had = await readList(list)
  const now = Object.fromEntries(found.map(({ path, seen }) => [path, seen.stamp]))
  const gone = Object.keys(had).filter((path) => had[path] !== now[path])
  const taken = found.filter(({ path }) => had[path] !== now[path] || !existsSync(join(copy, path)))
  if (gone.length + taken.length === 0) return true
  // Without its list, all of it is taken anew: a round that breaks off here leaves nothing half done.
  await rm(list, { force: true })
  const allowance: Allowance = { left: PLAIN_MAX }
  for (const path of gone) await removeTree(join(copy, path))
  for (const { path, seen } of taken) {
    await removeTree(join(copy, path))
    await cheapCopy(join(live, path), join(copy, path), allowance)
    await renameIn({ live, copy }, seen.naming)
  }
  await ignoredIn(between)
  if ((await standing(between)) !== before) return false
  await writeFile(list, JSON.stringify(now))
  return true
}

/**
 * Brings the copy's borrowed files to what the checkout has now. What did not change since the last round
 * stays; the rest is copied, and the branch looked at again after it.
 */
export async function borrowIgnored(between: Between): Promise<void> {
  // A commit or another branch in between: what was taken may be of either.
  for (let tries = 0; tries < 3; tries++) if (await take(between)) return
  throw new Error("The checkout kept moving while its ignored files were copied. Try again later.")
}
