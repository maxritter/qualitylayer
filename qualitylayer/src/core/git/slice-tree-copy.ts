import { constants } from "node:fs"
import { copyFile, lstat, mkdir, readlink, symlink } from "node:fs/promises"
import { dirname, join, relative } from "node:path"
import type { Ran } from "../checks.ts"
import type { Task } from "../task/store.ts"
import { git } from "./slice-git.ts"
import { covers, statusEntries } from "./worktree-status.ts"

/** "3 untracked files no session of this task wrote were": the files a clean copy left out as nobody's of the task. */
export const strayWords = (strays: readonly string[]): string =>
  `${strays.length} untracked file${strays.length === 1 ? "" : "s"} no session of this task wrote ${strays.length === 1 ? "was" : "were"}`

const STATIC_NOT_ISOLATED: Record<"nothing-else-changed" | "unnamed", string> = {
  "nothing-else-changed": ", since only this task's own files are changed in this checkout",
  unnamed: ", since its output names no file another session changed",
}

/**
 * Why a failed run was not run again on a clean copy, as the reply's words after its outcome; ""
 * for a run that was run again. The reason is the one that applied (`Ran.notIsolated`): the
 * output naming no file of another session is one of three, and was said for all of them.
 */
export function notIsolatedWords(ran: Pick<Ran, "first" | "notIsolated">): string {
  if (ran.first !== undefined) return ""
  const again = "(you can run the check again)"
  const reason = ran.notIsolated
  if (reason === undefined) return `; it was not run again on a clean copy ${again}`
  if (reason.why !== "unclaimed")
    return `; it was not run again on a clean copy${STATIC_NOT_ISOLATED[reason.why]} ${again}`
  const named = reason.named ?? []
  return named.length === 0
    ? `; it was not run again on a clean copy, since no other session's record claims a changed file of this checkout ${again}`
    : `; it was not run again on a clean copy: its output names ${named.join(", ")}, changed in this checkout, but no other session's record claims ${named.length === 1 ? "it, so it counts" : "them, so they count"} as this task's own (run the check again once ${named.length === 1 ? "it is" : "they are"} committed or gone)`
}

export function isolationHeader(left: string[], strays: string[]): string {
  const others = left.filter((path) => !strays.includes(path))
  const shown = (paths: string[]) => paths.slice(0, 5).join(", ") + (paths.length > 5 ? ", …" : "")
  const parts = [
    ...(others.length > 0
      ? [
          `${others.length} file${others.length === 1 ? "" : "s"} others changed in this checkout and have not committed were left out (${shown(others)})`,
        ]
      : []),
    ...(strays.length > 0 ? [`${strayWords(strays)} left out (${shown(strays)})`] : []),
  ]
  return `\n--- run again on a copy of HEAD plus this task's own files: ${parts.join("; ")} ---\n`
}

/** Copy one file of the work tree as it is: a link stays a link, a copy-on-write clone where the disk has them. */
async function copyAsIs(from: string, to: string): Promise<void> {
  const info = await lstat(from).catch(() => null)
  if (info === null) return
  if (info.isSymbolicLink()) await symlink(await readlink(from), to)
  else if (info.isFile()) await copyFile(from, to, constants.COPYFILE_FICLONE)
}

/** Installed dependencies are not tracked: the copy's folders point at the checkout's, as the base copy does. */
async function linkDependencies(root: string, dir: string): Promise<void> {
  const ignored = await git(root, [
    "ls-files",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--directory",
  ])
  for (const entry of ignored.text.split("\n")) {
    const folder = entry.replace(/\/$/, "")
    if (!/(^|\/)node_modules$/.test(folder)) continue
    await mkdir(dirname(join(dir, folder)), { recursive: true })
    await symlink(join(root, folder), join(dir, folder)).catch(() => undefined)
  }
}

async function copyWorkFiles(root: string, dir: string, wanted: string[]): Promise<void> {
  // A folder is made once, and every file in it waits for that same call: a file that only saw the
  // folder listed as made could copy into it before it existed.
  const made = new Map<string, Promise<string | undefined>>()
  for (let at = 0; at < wanted.length; at += 32)
    await Promise.all(
      wanted.slice(at, at + 32).map(async (path) => {
        const folder = dirname(join(dir, path))
        let folderMade = made.get(folder)
        if (!folderMade) {
          folderMade = mkdir(folder, { recursive: true })
          made.set(folder, folderMade)
        }
        await folderMade
        await copyAsIs(join(root, path), join(dir, path))
      }),
    )
}

/**
 * HEAD's files in `dir`, each as the work tree holds it except those in `foreign`, which are
 * HEAD's own, plus the slice's changed files that HEAD does not have yet. False when git cannot
 * list HEAD or write the files others changed.
 */
export async function populateSliceCopy(
  root: string,
  dir: string,
  changed: { own: readonly string[]; foreign: readonly string[] },
  scratch: string,
): Promise<boolean> {
  const listed = await git(root, ["ls-tree", "-r", "-z", "--name-only", "HEAD"])
  if (listed.code !== 0) return false
  const tracked = listed.text.split("\0").filter((path) => path !== "")
  const known = new Set(tracked)
  const left = new Set(changed.foreign)
  const wanted = [
    ...tracked.filter((path) => !left.has(path)),
    ...changed.own.filter((path) => !known.has(path)),
  ]
  await copyWorkFiles(root, dir, wanted)
  // The files others changed come from HEAD through a checkout, so filters, modes and links hold.
  const heads = changed.foreign.filter((path) => known.has(path))
  if (heads.length > 0) {
    const env = { GIT_INDEX_FILE: join(scratch, "head-index") }
    const read = await git(root, ["read-tree", "HEAD"], { env })
    const out = await git(root, ["checkout-index", "-f", "-z", "--stdin", `--prefix=${dir}/`], {
      env,
      input: heads.map((path) => `${path}\0`).join(""),
    })
    if (read.code !== 0 || out.code !== 0) return false
  }
  await linkDependencies(root, dir)
  return true
}

/**
 * The checkout's changed files: the slice's own, and those others changed (the task's records are
 * neither). `untracked` are the ones git does not track at all.
 */
export async function changedWorkFiles(
  task: Pick<Task, "repoRoot" | "dir">,
  own: readonly string[],
): Promise<{ own: string[]; foreign: string[]; untracked: Set<string> } | null> {
  const entries = await statusEntries(task.repoRoot)
  if (entries === null) return null
  const records = relative(task.repoRoot, task.dir).split("\\").join("/")
  const inRecords = (path: string) =>
    records !== "" && !records.startsWith("..") && path.startsWith(`${records}/`)
  const paths = [...entries.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return {
    own: paths.filter((path) => own.some((entry) => covers(entry, path))),
    foreign: paths.filter((path) => !own.some((entry) => covers(entry, path)) && !inRecords(path)),
    untracked: new Set(paths.filter((path) => entries.get(path) === "??")),
  }
}
