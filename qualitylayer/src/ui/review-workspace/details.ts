// What a file's header in the Review workspace says besides its path: why it changed (the cards that
// wrote it, or in words when no card did) and its tags. Read from the
// walkthrough the App already has; nothing here is written by an agent.

import type { ChangePart, WalkFile } from "../../core/review/walkthrough.ts"
import { type ReviewFileGroups, UNTRACED_WHY } from "../timeline/walkthrough-model.ts"

/** Where a file stands in the change. */
export type FileRole = "slice" | "decided" | "fix" | "document"

export type FileFacts = {
  role: FileRole
  /** The step that built it; null for a file outside every step. */
  slice: number | null
}

/** How each file of the change stands: its role and the step that built it. */
export function factsOf(view: ReviewFileGroups): Map<string, FileFacts> {
  const facts = new Map<string, FileFacts>()
  for (const s of view.slices)
    for (const f of s.files) facts.set(f.path, { role: "slice", slice: s.n })
  for (const f of view.decided)
    if (!facts.has(f.path)) facts.set(f.path, { role: "decided", slice: null })
  for (const f of view.fixes)
    if (!facts.has(f.path)) facts.set(f.path, { role: "fix", slice: null })
  for (const f of view.documents ?? [])
    if (!facts.has(f.path)) facts.set(f.path, { role: "document", slice: null })
  return facts
}

/** The tag words a file's status earns: a plain modification has none. */
export function kindWord(file: WalkFile): string {
  return file.status === "A"
    ? "new"
    : file.status === "D"
      ? "deleted"
      : file.status === "R"
        ? "renamed"
        : ""
}

/** The task ids and titles of every card of the build. */
export function titlesOf(view: ReviewFileGroups): Map<string, string> {
  return new Map(view.slices.flatMap((s) => s.tasks.map((t): [string, string] => [t.id, t.title])))
}

export type Why = {
  /** The cards that wrote the file, with their titles. */
  tasks: { id: string; title: string }[]
  /** What stands in words: when the agent chose it, when no card did, what a document is. */
  note: string
}

/** A file no card wrote for a step says in words why it changed. */
const OUTSIDE_WHY: Partial<Record<FileRole, string>> = {
  document: "The task's own document",
  fix: "Changed after your review, as you asked",
}

function noteOf(role: FileRole, written: string, tasks: Why["tasks"]): string {
  if (role === "decided")
    return written === "" ? "the agent's choice" : `${written} · the agent's choice`
  if (written !== "") return written
  return tasks.length === 0 ? "No step names it" : ""
}

/** Why a file changed. */
export function whyOf(
  file: WalkFile,
  facts: FileFacts | undefined,
  titles: ReadonlyMap<string, string>,
): Why {
  const role = facts?.role ?? "slice"
  const outside = file.untraced ? UNTRACED_WHY : OUTSIDE_WHY[role]
  if (outside !== undefined) return { tasks: [], note: outside }
  const tasks = file.tasks.map((id) => ({ id, title: titles.get(id) ?? "" }))
  return { tasks, note: noteOf(role, file.note?.trim() ?? "", tasks) }
}

/** Where a file's text was recorded says nothing of why it changed; one version of several is named. */
const WHOLE = ["Working tree", "All edits"]

/** Why one version of a file changed: the file's own reason, then the commit or edit it is. */
export function whyOfPart(why: Why, part: Pick<ChangePart, "kind" | "label">): Why {
  if (WHOLE.includes(part.label)) return why
  const version = part.kind === "commit" ? `commit ${part.label}` : part.label.toLowerCase()
  return { ...why, note: why.note === "" ? version : `${why.note} · ${version}` }
}
