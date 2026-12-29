// Pure model and storage helpers for ReviewWorkspace.

import type { LineFinding } from "../../core/review/findings.ts"
import type { WalkFile } from "../../core/review/walkthrough.ts"
import type { Anchor } from "../timeline/FilesChanged.tsx"
import { type CodeChange, listedFiles } from "./code-change.ts"
import type { DiffsModule } from "./load.ts"

export type Viewer = InstanceType<DiffsModule["CodeView"]>
export type FileDiff = ReturnType<DiffsModule["parsePatchFiles"]>[number]["files"][number]
export type Side = "additions" | "deletions"
export type SelectedRange = { start: number; end: number; side?: Side; endSide?: Side }
export type Slot = { key: string; el: HTMLElement }

/** The version a diff was read for; a file the server could not stamp falls back to its counts. */
export const stampOf = (f: WalkFile) => f.stamp ?? `${f.additions}-${f.deletions}`
/** What a Viewed mark holds: the file's text, which a commit of the same text leaves alone. */
export const contentMark = (f: WalkFile) => f.content ?? stampOf(f)
export const viewedKey = (taskId: string) => `ql:review-viewed:${taskId}`
export const SPLIT_KEY = "ql:review-split"

export function readViewed(taskId: string): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(viewedKey(taskId)) ?? "{}") as Record<string, string>
  } catch {
    return {}
  }
}

export function writeViewed(taskId: string, next: Record<string, string>): void {
  try {
    localStorage.setItem(viewedKey(taskId), JSON.stringify(next))
  } catch {
    // A full or blocked storage keeps the marks for this session only.
  }
}

/** How many of the change's files this person marked viewed, unchanged since. */
export function viewedCount(taskId: string, change: CodeChange): number {
  const marks = readViewed(taskId)
  return listedFiles(change).filter((f) => marks[f.path] === contentMark(f)).length
}

/** A line's text as the patch shows it: what Replace with starts from and what the comment quotes. */
export function lineTextOf(diff: FileDiff | undefined, anchor: Anchor): string {
  if (diff === undefined) return ""
  const add = anchor.side === "new"
  for (const h of diff.hunks) {
    const start = add ? h.additionStart : h.deletionStart
    const count = add ? h.additionCount : h.deletionCount
    if (anchor.line < start || anchor.line >= start + count) continue
    const lines = add ? diff.additionLines : diff.deletionLines
    const index = (add ? h.additionLineIndex : h.deletionLineIndex) + anchor.line - start
    return (lines[index] ?? "").replace(/\r?\n$/, "")
  }
  return ""
}

/** The lines a loaded diff adds and removes, for a file whose counts were not read with the list. */
export function countsOf(diffs: readonly FileDiff[]): { additions: number; deletions: number } {
  const hunks = diffs.flatMap((diff) => diff.hunks)
  return {
    additions: hunks.reduce((sum, hunk) => sum + hunk.additionLines, 0),
    deletions: hunks.reduce((sum, hunk) => sum + hunk.deletionLines, 0),
  }
}

/** A finding that needs the person: kept against its reviewer, or open, and not yet handled. */
export const needsYou = (f: LineFinding) =>
  (f.state === "open" || f.state === "kept") && f.disposition === undefined

export const darkNow = () => document.documentElement.classList.contains("dark")
export const slotKey = (path: string, side: Side, line: number) =>
  JSON.stringify([path, side, line])

/** Leave text fields and the App's keyboard chords alone. Checkboxes retain Escape navigation. */
export function typingOrChord(e: KeyboardEvent): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey) return true
  return (
    e.target instanceof Element &&
    e.target.closest("textarea, input:not([type=checkbox]), select, [contenteditable=true]") !==
      null
  )
}
