// What a round's copy of the repository borrows from the checkout, because Git does not track it: `.env`,
// installed packages, build folders. Each is a link, and none may lead back to the code checked out now.

import { lstatSync } from "node:fs"
import { symlink } from "node:fs/promises"
import { dirname, join, relative, resolve, sep } from "node:path"
import { linkInside } from "./paths.ts"
import { LEFTOVER, linkFolder } from "./round-packages.ts"

/** Runs git; `input` is what it reads. */
export type RunGit = (args: string[], input?: string) => Promise<string>
/** The checkout and the copy, with git in each. */
type Between = { live: string; copy: string; liveGit: RunGit; copyGit: RunGit }

const names = (text: string) => text.split("\0").filter(Boolean)
const entry = (path: string) => lstatSync(path, { throwIfNoEntry: false })

/** Whether a link of the copy's own stands on the way to it: then nothing can be put there. */
const behindLink = (copy: string, path: string): boolean => {
  const parent = dirname(path)
  return parent !== "." && linkInside(copy, parent) !== null
}

/**
 * What the checkout has ignored and the copy ignores too. Throws where the branch checked out now tracks
 * such a file: that `.env` or `node_modules` is its author's, not the person's.
 */
async function ignoredIn({ copy, liveGit, copyGit }: Between): Promise<string[]> {
  const staged = names(await liveGit(["ls-files", "--stage", "-z"]))
  // A link or a submodule may stand where a folder is ignored.
  const tracked = staged.flatMap((line) => {
    const path = line.slice(line.indexOf("\t") + 1)
    // What the copy has too is frozen in it.
    if (behindLink(copy, path) || entry(join(copy, path)) !== undefined) return []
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
      `The branch checked out now brings its own ${foreign.replace(/\/$/, "")}, which the commands would use in place of yours. They run again on another branch, or once you switch the trigger on anew.`,
    )
  return ignored.map((path) => path.replace(/\/$/, ""))
}

/** Links what the copy lacks of the checkout's ignored files; only real files and folders count. */
export async function borrowIgnored(between: Between): Promise<string[]> {
  const { live, copy } = between
  const ignored = await ignoredIn(between)
  const borrowed = new Set(ignored)
  const isCode = (path: string): boolean => {
    if (!path.startsWith(`${live}${sep}`)) return false
    let part = relative(live, path)
    while (part !== "." && !borrowed.has(part.replaceAll("\\", "/"))) part = dirname(part)
    return part === "."
  }
  for (const path of ignored) {
    const [source, target] = [resolve(live, path), resolve(copy, path)]
    const real = entry(source)
    const fits = entry(dirname(target))?.isDirectory() && !behindLink(copy, path)
    if (!fits || entry(target) !== undefined) continue
    if (real?.isDirectory()) await linkFolder({ live, copy, isCode }, path)
    else if (real?.isFile()) await symlink(source, target)
  }
  return ignored
}
