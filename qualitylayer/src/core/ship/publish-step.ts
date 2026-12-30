// The steps of the Create pull request sheet (publish.ts) as its callers see them: what a click sends,
// what a step answers, and what is said when nothing was done.

import type { Committed } from "./commit-approved.ts"
import type { Stopped } from "./commit-stopped.ts"
import { goesNow, type PushTarget } from "./push-target.ts"

export type PublishInput = {
  revision?: unknown
  /** The destination the sheet showed. */
  to?: unknown
  /** The commit an earlier step of the same click made: the revision the sheet showed is before it. */
  commit?: unknown
  message?: unknown
  branch?: unknown
  title?: unknown
  body?: unknown
  draft?: unknown
  base?: unknown
  reviewers?: unknown
}

export type PublishStep = "commit" | "push" | "create"

export type StepDone =
  | Committed
  | { done: true; branch: string; commit: string; note?: string }
  | { done: true; url: string | null; number: number | null; existing?: true; note?: string }

export type StepResult = StepDone | Stopped

export const NOT_YET: Record<PublishStep, string> = {
  commit: "Nothing was committed or pushed.",
  push: "Nothing was pushed.",
  create: "No pull request was created.",
}

export const elsewhere = (step: PublishStep, target: PushTarget): Stopped => ({
  done: false,
  why: "The place this goes to changed since the sheet was opened",
  state: `${NOT_YET[step]} ${goesNow(target)} Try again if that is right.`,
})
