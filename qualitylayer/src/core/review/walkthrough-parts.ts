// Pure section, risk, and slice helper functions for the task walkthrough.

import { type Note, noteTasks, sectionText, type Verdict } from "../docs/build-log.ts"
import { allTasks, type Outline, type TreeFile } from "../docs/outline.ts"
import { recordLineTail } from "../docs/record-lines.ts"
import { scopeText } from "../docs/scope.ts"
import { covers } from "../git/worktree-status.ts"
import { withoutNotes } from "../spans.ts"
import { isNoneLine } from "./none-line.ts"
import type { AcceptanceAsRun } from "./screen-evidence.ts"
import type { ChangedFileView } from "./summary.ts"
import type { WalkFile, Walkthrough } from "./walkthrough.ts"

export type RiskAtMerge = {
  /** This task's files no task card names. */
  outside: string[]
  /** Dependency manifests and lock files the change touched. */
  dependencies: string[]
  /** The amendments the build recorded. */
  amendments: number
}

const DEPENDENCY_FILE =
  /(^|\/)(package\.json|bun\.lockb?|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.(toml|lock)|go\.(mod|sum)|requirements[\w.-]*\.txt|pyproject\.toml|poetry\.lock|uv\.lock|Gemfile(\.lock)?|pom\.xml|build\.gradle(\.kts)?|composer\.(json|lock))$/i

/** The facts of *Changed from the Plan*, from the slices, the agent's own files, the notes and the points. */
export function riskAtMerge(
  view: Pick<Walkthrough, "slices" | "decided" | "fixes" | "points">,
  outline: Outline,
  notes: readonly Note[],
): RiskAtMerge {
  const own = [
    ...new Set(
      [...view.slices.flatMap((s) => s.files), ...view.decided, ...view.fixes].map((f) => f.path),
    ),
  ]
  // Compared file by file with the cards' Files, as the cards name them.
  const carded = allTasks(outline).flatMap((t) => t.files)
  return {
    outside: own.filter((path) => !carded.some((entry) => covers(entry, path))),
    dependencies: own.filter((path) => DEPENDENCY_FILE.test(path)),
    amendments: notes.filter((note) => note.kind === "amended").length,
  }
}

/** The decisions of the build, as `pages/state.ts` counts them. */
const DECISION_KINDS: ReadonlySet<Note["kind"]> = new Set(["tactical", "amended"])

export const plain = (text: string) =>
  text
    .replace(/\*\*|__/g, "")
    .replace(/\s+/g, " ")
    .trim()

/**
 * The decisions the build recorded for a slice: each note whose tasks include one of the slice's.
 * `null` asks for the Plan's own: the notes that name no task of any slice.
 */
export function decisionsOf(
  outline: Outline | null,
  notes: readonly Note[],
  slice: number | null,
): string[] {
  const sliceOf = new Map<string, number>()
  for (const s of outline?.slices ?? []) for (const t of s.tasks) sliceOf.set(t.id, s.n)
  return notes
    .filter((note) => DECISION_KINDS.has(note.kind))
    .filter((note) => {
      const slices = noteTasks(note).flatMap((id) => {
        const n = sliceOf.get(id)
        return n !== undefined ? [n] : []
      })
      return slice === null ? slices.length === 0 : slices.includes(slice)
    })
    .map((note) => plain(note.text))
    .filter((text) => text !== "")
}

/** The items of a section: its list items (a wrapped line joins its item), or its one paragraph. */
function itemsOf(section: string): string[] {
  const items: string[] = []
  let listed = false
  for (const raw of section.split(/\r?\n/)) {
    const prefix = /^\s*(?:[-*]|\d+[.)])/.exec(raw)
    const item = prefix === null ? null : recordLineTail(raw, prefix[0].length, 1, true)
    if (item !== null) {
      listed = true
      items.push(item)
    } else if (raw.trim() !== "" && listed && /^\s+\S/.test(raw) && items.length > 0)
      items[items.length - 1] = `${items[items.length - 1]} ${raw.trim()}`
  }
  if (!listed && section.trim() !== "") items.push(section.replace(/\s+/g, " ").trim())
  return items.filter((item) => item !== "" && !isNoneLine(item))
}

export const isUncommitted = (file: ChangedFileView) =>
  file.tag.kind === "other" && file.tag.uncommitted !== undefined

/** The not-this-task files git shows as changed but no commit holds, by when they were changed. */
export function uncommittedOf(other: readonly ChangedFileView[]): {
  uncommitted?: { before: string[]; during: string[] }
} {
  const named = (when: "before" | "during") =>
    other.filter((f) => f.tag.kind === "other" && f.tag.uncommitted === when).map((f) => f.path)
  const before = named("before")
  const during = named("during")
  return before.length + during.length > 0 ? { uncommitted: { before, during } } : {}
}

/** The Plan's *Scope* › *Out of scope* lines: what the task deliberately leaves alone. */
export const notDoingOf = (plan: string): string[] =>
  itemsOf(scopeText(sectionText(plan, "Scope")).out)

/** An agent's section of 03-verify.md as written: empty while the template's guidance stands. */
export const agentText = (review: string, heading: string) =>
  withoutNotes(sectionText(review, heading)).trim()

const treeNoteFor = (path: string, tree: readonly TreeFile[]): string | undefined => {
  const hit =
    tree.find((f) => f.path === path) ??
    tree.find((f) => f.path.endsWith(`/${path}`) || path.endsWith(`/${f.path}`))
  const note = hit?.note.trim()
  return note ? note : undefined
}

export const fileOf = (f: ChangedFileView, tree: readonly TreeFile[] = []): WalkFile => {
  const note = tree.length > 0 ? treeNoteFor(f.path, tree) : undefined
  return {
    path: f.path,
    ...(f.from !== undefined ? { from: f.from } : {}),
    status: f.status,
    additions: f.additions,
    deletions: f.deletions,
    ...(f.stamp !== undefined ? { stamp: f.stamp } : {}),
    tasks: f.tag.kind === "task" || f.tag.kind === "decided" ? f.tag.tasks : [],
    ...(f.tag.kind === "decided" ? { decided: true as const } : {}),
    ...(note !== undefined ? { note } : {}),
  }
}

/** Map each slice number to the Done means points whose acceptance steps finish on that slice. */
export function slicePointsOf(
  outline: Outline | null,
  acceptance: AcceptanceAsRun,
): Map<number, number[]> {
  const out = new Map<number, number[]>()
  if (outline === null || outline.proofOrder.length === 0 || !acceptance.points?.length) return out
  const stepSlice = new Map(outline.proofOrder.map((p) => [p.id.toUpperCase(), p.slice]))
  for (const point of acceptance.points) {
    const slices = point.steps
      .map((s) => stepSlice.get(s.id.toUpperCase()))
      .filter((n): n is number => n !== undefined)
    if (slices.length === 0) continue
    const completesAt = Math.max(...slices)
    out.set(completesAt, [...(out.get(completesAt) ?? []), point.n])
  }
  return out
}

/** The cited `evidence/…` path of a verdict, if it cites one. */
export const evidenceOf = (verdict: Verdict | undefined) =>
  verdict?.text.match(/`(evidence\/[^`\s]+)`/)?.[1] ?? null
