// Copies what Git ignores in a checkout without writing its bytes again: cloned on a Mac, sharing blocks or
// hard linked on Linux. A branch checked out later replaces files, it never writes into them.

import { dlopen } from "bun:ffi"
import { constants, type Stats } from "node:fs"
import {
  access,
  chmod,
  copyFile,
  link,
  lstat,
  mkdir,
  readdir,
  readlink,
  rm,
  symlink,
} from "node:fs/promises"
import { dirname, join } from "node:path"
import { cString } from "../filesystem/posix-ffi.ts"

const run = async (...command: string[]): Promise<boolean> =>
  (await Bun.spawn(command, { stdin: "ignore", stdout: "ignore", stderr: "ignore" }).exited) === 0

/** Opens the folders of the copy to writing; a file on Linux may be the person's own under a second name. */
async function openFolders(path: string, deep: boolean): Promise<void> {
  const stat = await lstat(path).catch(() => null)
  if (!stat?.isDirectory()) return
  await chmod(path, (stat.mode & 0o7777) | 0o700)
  if (deep) for (const name of await readdir(path)) await openFolders(join(path, name), deep)
}

/** Removes something of the copy, also what is locked or closed to writing. */
export async function removeTree(path: string): Promise<void> {
  const remove = () => rm(path, { recursive: true, force: true })
  await remove().catch(async (error) => {
    if (process.platform === "win32") throw error
    // On a Mac every file here is a clone, with the lock of the one it was made from.
    if (process.platform === "darwin") {
      await run("/usr/bin/chflags", "0", dirname(path))
      await run("/usr/bin/chflags", "-R", "0", path)
    }
    await openFolders(dirname(path), false)
    await openFolders(path, true)
    await remove()
  })
}

const CLONE_NOFOLLOW = 1
let clonefile: ((from: Buffer, to: Buffer, flags: number) => number) | undefined

/** One call for a whole folder; `cp -cR` takes fifteen times as long. */
function clone(source: string, target: string): boolean {
  clonefile ??= dlopen("/usr/lib/libSystem.B.dylib", {
    clonefile: { args: ["ptr", "ptr", "u32"], returns: "i32" },
  }).symbols.clonefile
  return clonefile(cString(source), cString(target), CLONE_NOFOLLOW) === 0
}

/** A file is copied outright up to this size: a command may write into it, and a link would pass that on. */
const SMALL = 50 * 1024 * 1024

/** What one round may still copy byte by byte, where the disk can share nothing. */
export type Allowance = { left: number }
export const PLAIN_MAX = 1024 * 1024 * 1024

/** The whole folder at once; false where the disk cannot, or where something in it cannot be read. */
async function atOnce(source: string, target: string): Promise<boolean> {
  if (process.platform === "darwin") return clone(source, target)
  if (process.platform !== "linux") return false
  for (const way of [["-a", "--reflink=always"], ["-al"]]) {
    if (await run("cp", ...way, "--", source, target)) return true
    await removeTree(target)
  }
  return false
}

const works = (action: Promise<unknown>): Promise<boolean> =>
  action.then(
    () => true,
    () => false,
  )

async function copyOne(
  source: string,
  target: string,
  { size, inFolder, allowance }: { size: number; inFolder: boolean; allowance: Allowance },
): Promise<void> {
  if (process.platform === "darwin" && clone(source, target)) return
  // The person cannot read it either, so nothing they run needs it.
  if (!(await works(access(source, constants.R_OK)))) return
  if (await works(copyFile(source, target, constants.COPYFILE_FICLONE_FORCE))) return
  await rm(target, { force: true })
  if (process.platform === "linux" && (inFolder || size > SMALL))
    if (await works(link(source, target))) return
  if (size > allowance.left)
    throw new Error(
      `${source} would be copied byte by byte, and all of these files together take more than 1 GB: QualityLayer's folder is on another disk than this checkout, or that disk cannot share files. Keep both on one disk.`,
    )
  allowance.left -= size
  await copyFile(source, target, constants.COPYFILE_EXCL)
}

/** Puts a file or folder of the checkout into the copy, without what the person cannot read either. */
export async function cheapCopy(
  source: string,
  target: string,
  allowance: Allowance,
  inFolder = false,
): Promise<void> {
  const stat: Stats | null = await lstat(source).catch(() => null)
  if (stat?.isSymbolicLink()) await symlink(await readlink(source), target)
  else if (stat?.isFile()) await copyOne(source, target, { size: stat.size, inFolder, allowance })
  else if (stat?.isDirectory() && (inFolder || !(await atOnce(source, target)))) {
    await mkdir(target)
    for (const name of await readdir(source).catch(() => []))
      await cheapCopy(join(source, name), join(target, name), allowance, true)
  }
}
