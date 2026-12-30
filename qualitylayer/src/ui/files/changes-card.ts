// What the Files tab's changes card says about the checkout: each changed file with the lines it added
// and removed, and the totals. A file git could not count (a new file too large to read) has no counts and
// is called a large file. The task's own plan folder is left out: its documents have their own rows.

import type { Changes } from "../api.ts"
import { isPlanPath } from "../parse-diff.ts"

export type ChangeRow = {
  path: string
  /** Lines added and removed; null for a large file, which nobody counted. */
  added: number | null
  removed: number | null
  unmeasured?: boolean
}

export type ChangeSummary = {
  rows: ChangeRow[]
  /** Lines added and removed over the files that were counted. */
  added: number
  removed: number
}

/** The files of the checkout's change against its base, committed or not, in the order git lists them. */
export function summarizeChanges(changes: Changes): ChangeSummary {
  const counted = changes.untrackedLines ?? {}
  const rows: ChangeRow[] = [
    ...changes.files.map((file) => ({
      path: file.path,
      added: file.additions,
      removed: file.deletions,
      ...(file.additions === null || file.deletions === null ? { unmeasured: true } : {}),
    })),
    ...(changes.untracked ?? []).map((path) => ({
      path,
      added: counted[path] ?? null,
      removed: counted[path] === undefined ? null : 0,
    })),
  ].filter((row) => !isPlanPath(row.path))
  return {
    rows,
    added: rows.reduce((sum, row) => sum + (row.added ?? 0), 0),
    removed: rows.reduce((sum, row) => sum + (row.removed ?? 0), 0),
  }
}

/** The path split where the file's name starts: the folders read dim, the name reads plain. */
export function splitPath(path: string): { dir: string; name: string } {
  const cut = path.lastIndexOf("/") + 1
  return { dir: path.slice(0, cut), name: path.slice(cut) }
}
