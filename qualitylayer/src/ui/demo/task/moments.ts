// The moments a long task passes through, named by its three steps: Plan, Implement and Verify (with
// Verify's modes), then shipped. Each says where the task is: its stage and Verify's mode, which
// files exist, whether a gate waits for the person, and what its agent is doing. The content of a
// moment (its questions, decisions, lanes) is the area modules' to add.

import type { Step } from "../../../core/docs/names.ts"
import type { Stage, VerifyMode } from "../../../core/task/stages.ts"

export const MOMENT_IDS = [
  "now",
  /** Plan: the helpers read the code while the agent prepares the questions. */
  "plan-reading",
  /** Plan waits for an answer: the batch on scope and what done means. */
  "plan-q",
  /** Plan waits for an answer: the choices the code leaves open, each resting on a finding. */
  "plan-choices",
  /** A change the agent handed back as too small: the task is closed at Plan with its ready prompt (`handback.ts`). */
  "plan-handed-back",
  /** Planned outside the App: Claude Code asks in the person's terminal; the App follows (`outside.ts`). */
  "plan-outside",
  /** The questions are answered and the agent draws the page. */
  "plan-work",
  /** The Plan before anything is written: the page shows the quiet state (`StepQuiet`). */
  "plan-quiet",
  /** The page is drawn; a second opinion reads it. */
  "plan-findings",
  /** The last question, before the page is drawn: when we may charge again. */
  "plan-decide",
  /** The page is drawn and waits for approval. */
  "plan-approve",
  /** The person asked for a limit on the wait: the page is drawn again, the earlier one is kept (`stops.ts`). */
  "plan-revised",
  /** The Plan of a small change waits for approval (`light.ts`). */
  "plan-light",
  /** The page changed after the approval, while the build runs: Compare shows both. */
  "plan-changed",
  /** The Plan is approved; the build waits to be started. */
  "impl-start",
  /** The same start card with the checkout on the main line (the demo's branch is in `branch.ts`). */
  "impl-start-main",
  /** The start card of a small change (`light.ts`). */
  "impl-start-light",
  /** The build a few minutes in: where Approve & start leads. */
  "impl-first",
  /** The build of a small change. */
  "impl-light",
  "impl-stopped",
  /** Its agent reached the usage limit; it goes on by itself once that resets. */
  "impl-limit",
  "impl-need",
  "impl-quiet",
  /** Planned in the App, built outside it: the Agent tab follows Codex in a terminal (`outside.ts`). */
  "impl-outside",
  "impl-outside-waits",
  "impl-outside-stopped",
  /** The project's checks and the scans run on the finished code; the reviewers wait for them. */
  "verify-running",
  /** The checks passed: a fresh reviewer and a second opinion read the change. */
  "verify-checking",
  /** A project check was already red: it reaches the independent review as context (`verify.ts`). */
  "verify-red",
  /** The agent fixed what the reviewer found: the reviewer looks at the fixes only (`verify.ts`). */
  "verify-fixing",
  /** Verify of a small change: its checks run, and no reviewer is due (`light.ts`). */
  "verify-light",
  /** The small change is proven and waits for the person's review. */
  "verify-light-ready",
  /** Verify is yours: every point passed, the person reviews and approves. */
  "verify",
  /** The same review with one result not shown and one check left red, each with the agent's reason. */
  "verify-left",
  /** The same review where the agent drew no page for the result: it reads as a pull request in plain text. */
  "verify-plain",
  /** Your comment reopened a standing pass: the fix is rechecked, Approve stays (`review.ts`). */
  "verify-rechecking",
  /** The final review of a build outside the App: Codex asks "Approve the change?" in its terminal. */
  "verify-outside",
  /** Approved a moment ago with a pull request chosen: it is still opening (`pull-request.ts`). */
  "approved-opening",
  /** Approved without a pull request: the change has not reached main yet. */
  "approved",
  /** Approved while the agents rechecked: the header says what they had checked. */
  "approved-recheck",
  /** After the approval: the pull request is open, its checks run (`pull-request.ts`). */
  "pr-open",
  /** One failing check waits on the person. */
  "pr-threads",
  /** The pull request was merged: the task is closed. */
  "pr-merged",
] as const

export type Moment = (typeof MOMENT_IDS)[number]

/** Verify turned to the person (yours or rechecking), including a build outside the App. */
export const atReview = (moment: Moment): boolean =>
  [
    "verify",
    "verify-left",
    "verify-plain",
    "verify-rechecking",
    "verify-outside",
    "verify-light-ready",
  ].includes(moment)

/** The moments of the small change, which needs no reviewer. */
export const isLight = (moment: Moment): boolean =>
  ["plan-light", "impl-start-light", "impl-light", "verify-light", "verify-light-ready"].includes(
    moment,
  )

export type Where = {
  stage: Stage
  /** Verify's mode at the moment; absent outside Verify. */
  mode?: VerifyMode
  /** A file its step has not written yet. */
  absent?: Step[]
  /** What waits for the person: the Plan's gate or the final approval . */
  waits?: "plan" | "final"
  /** Questions open in the step's batch. */
  open?: number
  /** The Plan is approved and Implement waits to be started. */
  starting?: true
  session: "busy" | "waiting" | "stopped" | "quiet"
  /** Words for the agent's state, as the status chip says them. */
  words: string
}

export const MOMENTS: Record<Moment, Where> = {
  now: { stage: "implement", session: "busy", words: "building the change" },
  "plan-reading": {
    stage: "plan",
    absent: ["plan"],
    session: "busy",
    words: "3 research helpers running",
  },
  "plan-q": {
    stage: "plan",
    absent: ["plan"],
    open: 4,
    session: "waiting",
    words: "waits for your answers",
  },
  "plan-choices": {
    stage: "plan",
    absent: ["plan"],
    open: 3,
    session: "waiting",
    words: "waits for your choices",
  },
  "plan-handed-back": {
    stage: "plan",
    session: "quiet",
    words: "handed the request back",
  },
  "plan-outside": {
    stage: "plan",
    absent: ["plan"],
    open: 4,
    session: "waiting",
    words: "asks you in your own agent",
  },
  "plan-work": { stage: "plan", absent: ["plan"], session: "busy", words: "drawing the page" },
  "plan-quiet": { stage: "plan", absent: ["plan"], session: "busy", words: "writing the Plan" },
  "plan-findings": {
    stage: "plan",
    session: "busy",
    words: "a second opinion reads the Plan",
  },
  "plan-decide": {
    stage: "plan",
    absent: ["plan"],
    session: "waiting",
    words: "waits for your answer",
  },
  "plan-approve": {
    stage: "plan",
    waits: "plan",
    session: "waiting",
    words: "waits for your decision · answers feedback as it comes",
  },
  "plan-revised": {
    stage: "plan",
    waits: "plan",
    session: "waiting",
    words: "waits for your decision · your wait limit is in the page",
  },
  "plan-changed": { stage: "implement", session: "busy", words: "building the change" },
  "plan-light": {
    stage: "plan",
    waits: "plan",
    session: "waiting",
    words: "waits for your decision",
  },
  // Approved: the build waits for the person to start it.
  "impl-start": {
    stage: "implement",
    absent: ["implement"],
    starting: true,
    session: "waiting",
    words: "Plan approved · start the build",
  },
  "impl-start-main": {
    stage: "implement",
    absent: ["implement"],
    starting: true,
    session: "waiting",
    words: "Plan approved · start the build",
  },
  "impl-start-light": {
    stage: "implement",
    absent: ["implement"],
    starting: true,
    session: "waiting",
    words: "Plan approved · start the build",
  },
  "impl-first": { stage: "implement", session: "busy", words: "building the change" },
  "impl-light": { stage: "implement", session: "busy", words: "building the change" },
  "impl-stopped": {
    stage: "implement",
    session: "stopped",
    words: "stopped while building",
  },
  "impl-limit": {
    stage: "implement",
    session: "quiet",
    words: "waits for its usage limit to reset",
  },
  "impl-need": {
    stage: "implement",
    session: "busy",
    words: "building the change · needs a test key from you",
  },
  "impl-quiet": {
    stage: "implement",
    session: "quiet",
    words: "quiet 7 min · last: running tests",
  },
  "impl-outside": { stage: "implement", session: "busy", words: "building outside the App" },
  "impl-outside-waits": {
    stage: "implement",
    session: "waiting",
    words: "waits for you in its window",
  },
  "impl-outside-stopped": {
    stage: "implement",
    session: "stopped",
    words: "stopped outside the App",
  },
  "verify-running": {
    stage: "verify",
    mode: "checking",
    session: "busy",
    words: "the project's checks are running",
  },
  "verify-checking": {
    stage: "verify",
    mode: "checking",
    session: "busy",
    words: "a fresh reviewer reads the change",
  },
  "verify-red": {
    stage: "verify",
    mode: "checking",
    session: "busy",
    words: "a fresh reviewer reads the change · one project check was already red",
  },
  "verify-fixing": {
    stage: "verify",
    mode: "fixing",
    session: "busy",
    words: "the reviewer looks at the fix",
  },
  "verify-light": {
    stage: "verify",
    mode: "checking",
    session: "busy",
    words: "the project's checks are running",
  },
  "verify-light-ready": {
    stage: "verify",
    mode: "yours",
    waits: "final",
    session: "waiting",
    words: "waits for your review",
  },
  verify: {
    stage: "verify",
    mode: "yours",
    waits: "final",
    session: "waiting",
    words: "waits for your review",
  },
  "verify-left": {
    stage: "verify",
    mode: "yours",
    waits: "final",
    session: "waiting",
    words: "waits for your review · one result is not shown",
  },
  "verify-plain": {
    stage: "verify",
    mode: "yours",
    waits: "final",
    session: "waiting",
    words: "waits for your review",
  },
  "verify-outside": {
    stage: "verify",
    mode: "yours",
    waits: "final",
    session: "waiting",
    words: "asks you in your own agent",
  },
  "verify-rechecking": {
    stage: "verify",
    mode: "rechecking",
    waits: "final",
    session: "busy",
    words: "checking the email about a cancelled order again after your comment",
  },
  "approved-opening": { stage: "shipped", session: "waiting", words: "opening the pull request" },
  approved: { stage: "shipped", session: "waiting", words: "approved · not merged yet" },
  "approved-recheck": { stage: "shipped", session: "waiting", words: "approved · not merged yet" },
  "pr-open": {
    stage: "shipped",
    session: "waiting",
    words: "pull request #436 open · checks running",
  },
  "pr-threads": {
    stage: "shipped",
    session: "waiting",
    words: "pull request #436 · 1 check failing",
  },
  "pr-merged": {
    stage: "shipped",
    session: "waiting",
    words: "merged into main",
  },
}
