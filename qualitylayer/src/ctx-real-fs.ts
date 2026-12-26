import { chmodSync, constants, statSync } from "node:fs"
import {
  appendFile,
  chmod,
  mkdir as fsMkdir,
  lstat,
  open,
  readdir,
  readFile,
  readlink,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises"
import { resolve, sep } from "node:path"
import { assertSafeDirectory, windows, writePrivateFile } from "./core/platform.ts"
import type { Fs, RecordIOPort } from "./ctx.ts"
import { atomicWrite, withFileLock } from "./file-lock.ts"
import { readAt } from "./files.ts"
import { publicationFs } from "./publication-fs.ts"
import { boundedRegularFile, type FileIdentity } from "./regular-file.ts"

function lazyRecordIO(home: string): RecordIOPort {
  let recordPort: Promise<RecordIOPort> | undefined
  const records = () =>
    (recordPort ??= import("./core/records/io.ts").then((module) => module.nativeRecordPort(home)))
  return {
    home: resolve(home),
    owner: async (owner) => (await records()).owner(owner),
    project: async (projectId) => (await records()).project(projectId),
  }
}

async function readByteSlice(path: string, offset: number, length?: number): Promise<Buffer> {
  const file = await open(path, "r")
  try {
    const size = (await file.stat()).size
    const bytes = Buffer.alloc(Math.max(0, Math.min(size - offset, length ?? size)))
    const { bytesRead } = await file.read(bytes, 0, bytes.length, offset)
    return bytes.subarray(0, bytesRead)
  } finally {
    await file.close()
  }
}

async function readRegularFileSafe(
  path: string,
  maxBytes: number,
  expected?: FileIdentity,
): Promise<Uint8Array> {
  const file = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  )
  try {
    return await boundedRegularFile(file, path, maxBytes, expected)
  } finally {
    await file.close()
  }
}

async function writeFileWithOptions(
  path: string,
  content: string,
  options?: { mode?: number; exclusive?: boolean },
): Promise<void> {
  if (windows && options?.mode === 0o600) {
    await writePrivateFile(path, content, options.exclusive)
    return
  }
  await writeFile(path, content, {
    encoding: "utf8",
    mode: options?.mode,
    flag: options?.exclusive ? "wx" : "w",
  })
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await Bun.file(path).stat()
    return true
  } catch {
    try {
      await readdir(path)
      return true
    } catch {
      return false
    }
  }
}

async function statPath(
  path: string,
): Promise<{ mtimeMs: number; size: number; mode?: number } | null> {
  try {
    const seen = await stat(path)
    return { mtimeMs: seen.mtimeMs, size: seen.size, mode: seen.mode }
  } catch {
    return null
  }
}

function lstatKind(seen: {
  isSymbolicLink(): boolean
  isFile(): boolean
  isDirectory(): boolean
}): "file" | "directory" | "symlink" | "other" {
  if (seen.isSymbolicLink()) return "symlink"
  if (seen.isFile()) return "file"
  return seen.isDirectory() ? "directory" : "other"
}

async function lstatPath(
  path: string,
): Promise<{ kind: "file" | "directory" | "symlink" | "other"; mode: number } | null> {
  try {
    const seen = await lstat(path)
    return { kind: lstatKind(seen), mode: seen.mode }
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code
    if (code === "ENOENT" || code === "ENOTDIR") return null
    throw cause
  }
}

/**
 * The home is this person's alone: a task's events and a check's log are written with everyday file
 * modes, and the folder above them keeps other accounts out. A home of an older version is closed
 * here; one on a disk without modes, or that is someone else's, stays as it is.
 */
export function closeHome(home: string): void {
  try {
    if ((statSync(home).mode & 0o077) !== 0) chmodSync(home, 0o700)
  } catch {
    // Not made yet, or not ours to change.
  }
}

export function createRealFs(home: string): Fs {
  const fs: Fs = {
    recordIO: lazyRecordIO(home),
    assertSafeDirectory,
    atomicWrite,
    withLock: withFileLock,
    readFile: (path) => readAt(path, () => readFile(path, "utf8")),
    readRange: async (path, offset, length) =>
      (await readByteSlice(path, offset, length)).toString("utf8"),
    readByteRange: (path, offset, length) => readByteSlice(path, offset, length),
    readBytes: (path) => readAt(path, async () => new Uint8Array(await readFile(path))),
    readRegularFile: readRegularFileSafe,
    writeFile: writeFileWithOptions,
    append: async (path, content) => {
      await appendFile(path, content, "utf8")
    },
    mkdir: async (path, options) => {
      if (path === home || path.startsWith(home + sep))
        await fsMkdir(home, { recursive: true, mode: 0o700 })
      await fsMkdir(path, { recursive: true, mode: options?.mode })
      if (options?.mode !== undefined) await chmod(path, options.mode)
    },
    exists: pathExists,
    readdir: (path) => readAt(path, () => readdir(path)),
    entries: (path) =>
      readAt(path, async () =>
        (await readdir(path, { withFileTypes: true })).map((entry) => ({
          name: entry.name,
          kind: entry.isFile() ? "file" : entry.isDirectory() ? "directory" : "other",
        })),
      ),
    remove: (path) => rm(path, { recursive: true, force: true }),
    stat: statPath,
    lstat: lstatPath,
    readlink,
    touch: async (path, atMs) => {
      const at = new Date(atMs)
      await utimes(path, at, at)
    },
  }
  fs.forPublication = (anchor, folder) => publicationFs(fs, anchor, folder)
  return fs
}
