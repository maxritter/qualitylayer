// A stop: a stage that ends in the person's decision. What the App, the CLI replies and the exports
// know about it. The page is the agent's; every fact here comes from QualityLayer's own records.
// Types only: the App imports them.

import type { ChangedFile } from "../ship/changed-since-review.ts"

export type ProofRowState =
  | "checking"
  | "proven"
  | "failed"
  | "not-run"
  | "not-shown"
  | "yours"
  | "confirmed"

/**
 * One result the person can check: a Done means point with what came of it. The App draws these rows
 * itself, right under the page's frame: a script inside the page could repaint a tick drawn in it.
 */
export type ProofRow = {
  point: number
  title: string
  /** The sentence under the point, as the agreement writes it. */
  how: string
  state: ProofRowState
  words: string
  /** What proved it, where one thing did. */
  proof?: {
    by: "command" | "reviewer" | "person" | "picture"
    command?: string
    /** The picture shows the change as it was before the last edit. */
    old?: true
  }
  /** What the reviewer said it ran and saw, or what is wrong. */
  said?: string
  /** What the state alone does not say: how it was shown, or why it is open. */
  otherwise?: string
  evidence: ProofEvidence[]
  /** What was agreed to be tried for it, each with what came of it; absent for a point without steps. */
  steps?: ProofRowStep[]
}

export type ProofEvidence = { file: string; kind: "picture" | "output" }

export type ProofRowStep = {
  id: string
  action: string
  expected: string
  /** A bug's step: what it shows before the fix. */
  before?: string
  /** How it ran, in words; absent until something proved it. */
  ran?: string
  evidence: ProofEvidence[]
}

/** The one line above a page. */
export type StopFacts = {
  points: { proven: number; total: number; failed: number; yours: number } | null
  checks: { passed: number; failed: number } | null
  /** Which of the project's commands ran, said where no Plan named them to the person before. */
  ran?: string
  /** What was due and did not run; what a setting turned off is not listed. */
  notRun: { name: string; why?: string }[]
  /** Red, and no agent could fix it: `why` says since when and the reason. */
  red: { name: string; why: string }[]
  /** What a reviewer or a scan found and the agent left, a point left without proof, a review nobody did. */
  left?: { what: string; why: string; security?: true }[]
  /** Bugs a reviewer rated medium or low: shown, and nothing waits for them. */
  smaller?: { what: string; security?: true }[]
  /** The change holds no file at all. */
  empty?: true
  /** Code files that changed after the last reading of the change, and that nobody read again. */
  unread?: string[]
  /** Files that lay in the checkout while the checks or proofs ran, and are not in the change. */
  beside?: string[]
  /** Files with a secret's name in the commits of this change. */
  secrets?: string[]
  /** The code, the Plan or its review changed since the pass these facts come from; `words` says which. */
  moved: boolean
  /** The files that changed since; `task` is the other task of this checkout that changed one last. */
  changed?: ChangedFile[]
  words: string
}

export type StopPage = {
  /** The artifact's name in the task. */
  name: string
  file: string
  revision: string
  drawnAt: number
  /** The task's files that changed after the page was drawn; null while it is current. */
  older: string[] | null
  changedSinceApproval: boolean
  /** An earlier copy the person saw or approved is kept, so the two can be compared. */
  compare: boolean
}

export type StopView = {
  /** The factory's stage id, or the step's name for a task without a factory run. */
  stop: string
  gate: string | null
  /** What the factory asks the person to review here. */
  ask: string | null
  state: "working" | "open" | "decided" | "skipped" | "none"
  page: StopPage | null
  facts: StopFacts | null
  proof: ProofRow[]
}
