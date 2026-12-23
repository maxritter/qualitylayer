// Pure model and storage helpers for ReviewWorkspace.

import type { LineFinding } from "../../core/review/findings.ts"
import { isGeneratedPath } from "../../core/review/generated.ts"
import type { WalkFile } from "../../core/review/walkthrough.ts"
import type { Anchor } from "../timeline/FilesChanged.tsx"
import { type ReviewFileGroups, rowsOf } from "../timeline/Walkthrough.tsx"
import type { DiffsModule } from "./load.ts"

export type Viewer = InstanceType<DiffsModule["CodeView"]>
export type FileDiff = ReturnType<DiffsModule["parsePatchFiles"]>[number]["files"][number]
export type Side = "additions" | "deletions"
export type SelectedRange = { start: number; end: number; side?: Side; endSide?: Side }
export type Slot = { key: string; el: HTMLElement }

/** What the tree folds away until the person asks: generated files and the task's documents. */
export type Folds = { generated: boolean; documents: boolean }
export const FOLDED: Folds = { generated: false, documents: false }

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

/** The files the person reads: the code, without generated files unless there is nothing else. */
export function filesInChange(view: ReviewFileGroups): number {
  return filesOf(view).order.length || foldCounts(view).generated
}

/** How many generated files the tree folds, and how many documents stand apart from the code. */
export function foldCounts(view: ReviewFileGroups) {
  const generated = new Set<string>()
  for (const row of rowsOf(view))
    for (const f of row.files) if (isGeneratedPath(f.path)) generated.add(f.path)
  return { generated: generated.size, documents: view.documents?.length ?? 0 }
}

/** How many of the change's files this person marked viewed, unchanged since. */
export function viewedCount(taskId: string, view: ReviewFileGroups): number {
  const marks = readViewed(taskId)
  return filesOf(view).order.filter((f) => marks[f.path] === contentMark(f)).length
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

/** Every file once, in the order the tree lists them; the folds say what is drawn besides the code. */
export function filesOf(view: ReviewFileGroups, folds: Folds = FOLDED) {
  const groups = rowsOf(view)
    .map((row) => ({
      ...row,
      files: folds.generated ? row.files : row.files.filter((f) => !isGeneratedPath(f.path)),
    }))
    .filter((row) => row.files.length > 0)
  const documents = view.documents ?? []
  if (folds.documents && documents.length > 0)
    groups.push({
      key: "documents",
      n: null,
      title: "The task's documents",
      summary: "",
      tasks: [],
      decisions: [],
      files: documents,
    })
  const seen = new Set<string>()
  const order: WalkFile[] = []
  for (const g of groups)
    for (const f of g.files)
      if (!seen.has(f.path)) {
        seen.add(f.path)
        order.push(f)
      }
  return { groups, order }
}

/** Leave text fields and the App's keyboard chords alone. Checkboxes retain Escape navigation. */
export function typingOrChord(e: KeyboardEvent): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey) return true
  return (
    e.target instanceof Element &&
    e.target.closest("textarea, input:not([type=checkbox]), select, [contenteditable=true]") !==
      null
  )
}
