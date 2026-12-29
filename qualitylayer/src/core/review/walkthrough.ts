// A task's change as Code shows it: its files, what reviewers and checks found on their lines, and the
// recorded screens. JSON-plain (`GET /api/tasks/:id/walkthrough`), so the App reads it as it is sent.

import type { LineFinding } from "./findings.ts"
import type { WalkScreen } from "./screen-pairs.ts"

/** One recorded version of a file of the change. */
export type ChangePart = {
  id: string
  stamp: string
  path: string
  from?: string
  status: string
  additions: number | null
  deletions: number | null
  kind: "commit" | "working"
  label: string
}

export type WalkFile = {
  path: string
  /** The path before a rename. */
  from?: string
  /** git's status letter: A added, M modified, D deleted, R renamed. */
  status: string
  additions: number | null
  deletions: number | null
  /** What both its sides are now, and how they were recorded: a diff and a comment name it. */
  stamp?: string
  /** What it holds now, whatever recorded it: a commit of the same text keeps it, and the Viewed mark. */
  content?: string
  /** Exact own patch revisions, in the order returned by the file's patch request. */
  parts?: ChangePart[]
  /** A retained working revision is readable history, not a claim about the current checkout. */
  current?: "changed" | "unavailable"
  /** Changed in the checkout with no record of who changed it. */
  untraced?: true
}

export type ChangeHistory = "registered" | "unavailable"

export type Walkthrough = {
  files: WalkFile[]
  /** Local diagnostics only; native source records are never exported with shared task material. */
  changeScope?: {
    history?: ChangeHistory
    candidate?: true
    /** The head of the commits these files are read from, when they are not the task's own change. */
    range?: string
    pending: { path: string; reason: string }[]
    workingFiles: string[]
    localOnlyFiles?: string[]
  }
  findings?: LineFinding[]
  screens?: WalkScreen[]
}
