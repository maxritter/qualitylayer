// Copies what Git ignores in a checkout without writing its bytes again: cloned on a Mac, sharing blocks or
// hard linked on Linux. A branch checked out later replaces files, it never writes into them.

import { dlopen } from "bun:ffi"
import { constants } from "node:fs"
import { copyFile, cp, rm } from "node:fs/promises"
import { cString } from "../filesystem/posix-ffi.ts"

const run = async (...command: string[]): Promise<boolean> =>
  (await Bun.spawn(command, { stdin: "ignore", stdout: "ignore", stderr: "ignore" }).exited) === 0

/** Removes a folder, one with folders in it that nobody may write to as well. */
export async function removeTree(path: string): Promise<void> {
  const remove = () => rm(path, { recursive: true, force: true })
  await remove().catch(async (error) => {
    if (process.platform === "win32") throw error
    await run("chmod", "-R", "u+rwX", path)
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
/** What is copied byte by byte where the disk can share nothing. */
const PLAIN_MAX = 1024 * 1024 * 1024

export type Sized = { size: number; folder: boolean }

async function shared(source: string, target: string, { size, folder }: Sized): Promise<boolean> {
  if (process.platform === "darwin") return clone(source, target)
  if (process.platform !== "linux") return false
  const ways = [["-a", "--reflink=always"], ...(folder || size > SMALL ? [["-al"]] : [])]
  for (const way of ways) {
    if (await run("cp", ...way, "--", source, target)) return true
    await removeTree(target)
  }
  return false
}

export async function cheapCopy(source: string, target: string, sized: Sized): Promise<void> {
  if (await shared(source, target, sized)) return
  const { size, folder } = sized
  if (size > PLAIN_MAX)
    throw new Error(
      `${source} takes ${(size / 1024 ** 3).toFixed(1)} GB, which would be copied in full: QualityLayer's folder is on another disk than this checkout, or that disk cannot share files. Keep both on one disk.`,
    )
  if (!folder) await copyFile(source, target, constants.COPYFILE_EXCL)
  else if (process.platform === "win32")
    await cp(source, target, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true })
  else if (!(await run("cp", "-Rp", source, target)))
    throw new Error(`${source} could not be copied for the commands.`)
}
