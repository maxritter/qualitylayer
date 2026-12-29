// The opened change stands still while agents write: lines never move under the person's eyes. These
// pure functions say what is newer beside it, and take single files or everything over when they ask.

import type { LineFinding } from "../../core/review/findings.ts"
import type { CodeChange } from "./code-change.ts"
import { contentMark } from "./workspace-model.ts"

/** What changed since the change was opened, by path. */
export type Newer = { changed: string[]; added: string[]; removed: string[] }
export const NOTHING_NEWER: Newer = { changed: [], added: [], removed: [] }

const byPath = (change: CodeChange) => new Map(change.files.map((file) => [file.path, file]))

/** A commit of the same text is not newer: files are compared by what they hold. */
export function newerThan(shown: CodeChange, latest: CodeChange): Newer {
  if (shown === latest) return NOTHING_NEWER
  const [before, now] = [byPath(shown), byPath(latest)]
  return {
    changed: [...now].flatMap(([path, file]) => {
      const old = before.get(path)
      return old !== undefined && contentMark(old) !== contentMark(file) ? [path] : []
    }),
    added: [...now.keys()].filter((path) => !before.has(path)),
    removed: [...before.keys()].filter((path) => !now.has(path)),
  }
}

export const newerCount = ({ changed, added, removed }: Newer): number =>
  changed.length + added.length + removed.length

/** `shown` with these files as they are now; one that is no longer part of the change leaves. */
export function takeFiles(
  shown: CodeChange,
  latest: CodeChange,
  paths: readonly string[],
): CodeChange {
  const now = byPath(latest)
  return {
    ...shown,
    files: shown.files.flatMap((file) =>
      paths.includes(file.path) ? (now.get(file.path) ?? []) : file,
    ),
  }
}

/** The findings for the text on screen: today's, except on files that are shown as they were. */
export function findingsFor(
  shown: CodeChange,
  latest: CodeChange,
  newer: Newer,
): LineFinding[] | undefined {
  if (!shown.findings && !latest.findings) return undefined
  const old = new Set([...newer.changed, ...newer.removed])
  return [
    ...(latest.findings ?? []).filter((finding) => !old.has(finding.file)),
    ...(shown.findings ?? []).filter((finding) => old.has(finding.file)),
  ]
}
