// Where a finding may point: a file inside the checkout, never through a link that leaves it.
import { lstatSync, realpathSync } from "node:fs"
import { isAbsolute, relative, resolve, sep } from "node:path"
import { isSafeRelPath } from "./digest.ts"

export function canonicalRootOf(root: string): string {
  try {
    return realpathSync(root)
  } catch {
    return resolve(root)
  }
}

function isContainedInRoot(root: string, candidatePath: string): boolean {
  const delta = relative(root, candidatePath)
  return delta === "" || (!isAbsolute(delta) && delta !== ".." && !delta.startsWith(`..${sep}`))
}

/** Validates a finding file path against checkout containment and symlink escapes. */
export function validateFindingFilePath(
  root: string,
  file: string | null,
): { ok: boolean; normalized: string | null } {
  if (file === null) return { ok: true, normalized: null }
  if (!isSafeRelPath(file)) return { ok: false, normalized: null }
  const resolvedRoot = canonicalRootOf(root)
  const abs = resolve(resolvedRoot, file)
  if (!isContainedInRoot(resolvedRoot, abs)) return { ok: false, normalized: null }
  try {
    if (lstatSync(abs).isSymbolicLink() && !isContainedInRoot(resolvedRoot, realpathSync(abs))) {
      return { ok: false, normalized: null }
    }
  } catch {
    // Non-existent relative paths (e.g. fixtures or deleted files) stay valid once contained.
  }
  return { ok: true, normalized: file }
}
