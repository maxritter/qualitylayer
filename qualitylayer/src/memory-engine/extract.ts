import { createHash, randomUUID } from "node:crypto"
import { chmod, lstat, mkdir, open, readdir, readFile, rename, rm, utimes } from "node:fs/promises"
import { join, resolve } from "node:path"
import type { MemoryEnginePayload } from "./payload.ts"

export function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex")
}

export async function privateDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 })
  const info = await lstat(path)
  if (!info.isDirectory() || info.isSymbolicLink())
    throw new Error("Linked memory directories are refused")
  await chmod(path, 0o700)
}

/** A version that no process materialized for this long is removed by the next one. */
export const ENGINE_KEEP_MS = 24 * 60 * 60 * 1000

/**
 * Removes the other engine versions under `engines` that no process used for a day: an older App
 * and a newer CLI running side by side during an upgrade each keep their own, and a version whose
 * folder is gone extracts itself again. Only 64-hex real folders are touched; links are left alone.
 */
async function pruneOldEngines(engines: string, current: string): Promise<void> {
  const cutoff = Date.now() - ENGINE_KEEP_MS
  for (const name of await readdir(engines).catch(() => [] as string[])) {
    if (name === current || !/^[a-f0-9]{64}$/.test(name)) continue
    const path = join(engines, name)
    try {
      const info = await lstat(path)
      if (info.isDirectory() && !info.isSymbolicLink() && info.mtimeMs < cutoff)
        await rm(path, { recursive: true, force: true })
    } catch {
      // Another process removed or replaced it meanwhile; the next start tries again.
    }
  }
}

/** Marks the version as used now, then removes old ones; neither step can fail the start. */
async function settle(engines: string, directory: string, current: string): Promise<void> {
  const now = new Date()
  await utimes(directory, now, now).catch(() => {})
  await pruneOldEngines(engines, current)
}

export async function materializeMemoryEngine(
  home: string,
  payload: MemoryEnginePayload,
): Promise<string> {
  if (!/^[a-f0-9]{64}$/.test(payload.sha256)) throw new Error("Invalid pinned memory engine hash")
  const target = `${process.platform}-${process.arch}`
  if (payload.target !== target)
    throw new Error(`Memory engine target ${payload.target} does not match ${target}`)
  const root = resolve(home)
  await privateDirectory(root)
  const memory = join(root, "memory")
  await privateDirectory(memory)
  const engines = join(memory, "engine")
  await privateDirectory(engines)
  const directory = join(engines, payload.sha256)
  await privateDirectory(directory)
  const executable = join(directory, process.platform === "win32" ? "engram.exe" : "engram")
  const verify = async (path: string) => {
    const info = await lstat(path)
    if (!info.isFile() || info.isSymbolicLink() || info.size > 64 * 1024 * 1024)
      throw new Error("Invalid memory engine file")
    if (digest(await readFile(path)) !== payload.sha256)
      throw new Error("Pinned memory engine checksum mismatch")
  }
  try {
    await verify(executable)
    await chmod(executable, 0o700)
    await settle(engines, directory, payload.sha256)
    return executable
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
  const bytes = await payload.bytes()
  if (bytes.byteLength > 64 * 1024 * 1024 || digest(bytes) !== payload.sha256)
    throw new Error("Embedded memory engine checksum mismatch")
  const temporary = join(directory, `.${randomUUID()}.tmp`)
  try {
    const file = await open(temporary, "wx", 0o700)
    try {
      await file.writeFile(bytes)
      await file.sync()
    } finally {
      await file.close()
    }
    await verify(temporary)
    await rename(temporary, executable)
    await verify(executable)
    await settle(engines, directory, payload.sha256)
    return executable
  } finally {
    await rm(temporary, { force: true })
  }
}
