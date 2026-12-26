// The JSON files of a Design Artifact folder: one file per part, one folder per collection.

import { lstat, readdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { err, ok, type Result } from "../../ctx.ts"
import { assertSafePath, safeMkdir, safeReadText, safeWriteText } from "../product/safe-fs.ts"
import { isSafeId } from "./schema.ts"

/** A sorted folder of `<id>.json` entries; a missing one has none. */
export async function readJsonDir<T extends { id: string }>(
  boundaryRoot: string,
  dir: string,
): Promise<Result<Record<string, T>>> {
  const checkedDir = await assertSafePath(boundaryRoot, dir)
  if (!checkedDir.ok) return checkedDir
  let names: string[]
  try {
    names = (await readdir(checkedDir.data))
      .filter((n) => n.endsWith(".json"))
      .sort((a, b) => a.localeCompare(b))
  } catch {
    return ok({})
  }
  const out: Record<string, T> = {}
  for (const file of names) {
    const stem = file.slice(0, -5)
    if (!isSafeId(stem)) continue
    const textRes = await safeReadText(boundaryRoot, join(checkedDir.data, file))
    if (!textRes.ok) return textRes
    if (textRes.data === null) continue
    try {
      const parsed = JSON.parse(textRes.data) as T
      if (parsed && isSafeId(parsed.id)) out[parsed.id] = parsed
    } catch {
      // Skip malformed entry; validation reports missing references
    }
  }
  return ok(out)
}

export async function readJsonFile<T>(
  boundaryRoot: string,
  path: string,
  fallback: T,
): Promise<Result<T>> {
  const textRes = await safeReadText(boundaryRoot, path)
  if (!textRes.ok) return textRes
  if (textRes.data === null) return ok(fallback)
  try {
    return ok(JSON.parse(textRes.data) as T)
  } catch {
    return ok(fallback)
  }
}

export function writeJsonFile(boundaryRoot: string, path: string, value: unknown) {
  return safeWriteText(boundaryRoot, path, `${JSON.stringify(value, null, 2)}\n`)
}

/** Makes the folder hold exactly these entries: others are removed, all of these are written. */
export async function syncJsonDir<T extends { id: string }>(
  boundaryRoot: string,
  dir: string,
  map: Record<string, T>,
): Promise<Result<void>> {
  const made = await safeMkdir(boundaryRoot, dir)
  if (!made.ok) return made
  const wanted = new Set(Object.keys(map).map((id) => `${id}.json`))
  const existing = await readdir(made.data).catch(() => [])
  for (const name of existing) {
    if (!name.endsWith(".json") || wanted.has(name)) continue
    const target = join(made.data, name)
    const st = await lstat(target).catch(() => null)
    if (st?.isSymbolicLink())
      return err({ code: "bad_args", message: `refusing to remove symbolic link: ${name}` })
    await rm(target, { force: true })
  }
  for (const [id, item] of Object.entries(map)) {
    const written = await writeJsonFile(boundaryRoot, join(made.data, `${id}.json`), item)
    if (!written.ok) return written
  }
  return ok(undefined)
}
