// Safe repository-contained filesystem helpers for workspace files.
// Refuses symlinks at every path segment, enforces realpath containment within `boundaryRoot`,
// and caps individual file reads.

import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises"
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { err, ok, type Result } from "../../ctx.ts"

const MAX_STORE_FILE_BYTES = 2 * 1024 * 1024

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

function isWithin(rootReal: string, candidateReal: string): boolean {
  const rel = relative(rootReal, candidateReal)
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))
}

/**
 * Verify that every existing segment from `boundaryRoot` to `targetPath` is not a symbolic link
 * and that the deepest existing ancestor resolves inside `boundaryRoot`.
 */
export async function assertSafePath(
  boundaryRoot: string,
  targetPath: string,
): Promise<Result<string>> {
  let rootReal: string
  try {
    rootReal = await realpath(boundaryRoot)
  } catch {
    return bad(`boundary directory does not exist: ${boundaryRoot}`)
  }
  const absTarget = resolve(targetPath)
  const absRoot = resolve(boundaryRoot)
  const rel = relative(absRoot, absTarget)
  if (rel.startsWith("..") || isAbsolute(rel)) {
    return bad(`path escapes boundary root: ${targetPath}`)
  }
  const unsafe = await unsafeSegment(absRoot, rootReal, rel)
  return unsafe ? bad(unsafe) : ok(absTarget)
}

/** Why an existing segment of `rel` is unsafe; segments that do not exist yet end the walk. */
async function unsafeSegment(absRoot: string, rootReal: string, rel: string) {
  let cur = absRoot
  for (const seg of rel.split(sep).filter(Boolean)) {
    cur = join(cur, seg)
    const st = await lstat(cur).catch(() => null)
    if (st === null) return null
    if (st.isSymbolicLink()) return `symbolic link is not allowed in workspace path: ${rel}`
    if (!isWithin(rootReal, await realpath(cur)))
      return `resolved path escapes boundary root: ${rel}`
  }
  return null
}

/** Read a UTF-8 file safely within `boundaryRoot`, refusing symlinks and files over `maxBytes`. */
export async function safeReadText(
  boundaryRoot: string,
  filePath: string,
  maxBytes = MAX_STORE_FILE_BYTES,
): Promise<Result<string | null>> {
  const checked = await assertSafePath(boundaryRoot, filePath)
  if (!checked.ok) return checked
  const st = await lstat(checked.data).catch(() => null)
  if (st === null) return ok(null)
  if (st.isSymbolicLink() || !st.isFile()) {
    return bad(`expected regular file without symlinks: ${filePath}`)
  }
  if (st.size > maxBytes) {
    return bad(`file exceeds maximum size (${maxBytes} bytes): ${filePath}`)
  }
  return ok(await readFile(checked.data, "utf8"))
}

/** Create a directory safely inside `boundaryRoot` (refusing any symlink along the path). */
export async function safeMkdir(boundaryRoot: string, dirPath: string): Promise<Result<string>> {
  const checked = await assertSafePath(boundaryRoot, dirPath)
  if (!checked.ok) return checked
  await mkdir(checked.data, { recursive: true })
  return assertSafePath(boundaryRoot, dirPath)
}

/** Write a UTF-8 file safely inside `boundaryRoot` (refusing symlinks on parent or target). */
export async function safeWriteText(
  boundaryRoot: string,
  filePath: string,
  content: string,
): Promise<Result<void>> {
  const parent = await safeMkdir(boundaryRoot, dirname(filePath))
  if (!parent.ok) return parent
  const checked = await assertSafePath(boundaryRoot, filePath)
  if (!checked.ok) return checked
  const existing = await lstat(checked.data).catch(() => null)
  if (existing?.isSymbolicLink()) {
    return bad(`refusing to write through symbolic link: ${filePath}`)
  }
  await writeFile(checked.data, content, "utf8")
  return ok(undefined)
}
