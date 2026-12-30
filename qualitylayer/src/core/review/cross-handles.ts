// Formatting review handles, lock reasons, failure notices, and Plan review handoff status.

import type { Ctx } from "../../ctx.ts"
import type { Reviewer } from "../agents/binary.ts"
import { readComments } from "../gate/comments.ts"
import { GATE_WAIT } from "../gate/outside-wait.ts"
import { reviewFindings } from "../task/items.ts"
import type { Task } from "../task/store.ts"
import { type ReviewRun, type ReviewState, readRun } from "./cross-runs.ts"
import { type ReviewKind, type ReviewPoint, reviewFile } from "./cross-step.ts"

/** What `gate open` and `next` hand the agent for a review in flight. */
export type ReviewHandle = {
  point: ReviewPoint
  by: Reviewer
  name: string
  model: string
  state: ReviewState
  file: string
  started: number
  status: string
  instructions: string
  /** Set when the review did not complete: why, in plain words. */
  reason?: string
  /**
   * In the App, the command that checks the review's status (`qualitylayer next`, returns at once);
   * outside it, `qualitylayer gate wait`, which blocks until the review is in.
   */
  wait: string
  /** `sonnet` and `same-family`: see `ReviewKind`. */
  kind?: ReviewKind
  /** Why this reviewer, when the review's record says. */
  why?: string
}

export const PLAN_REVIEW_HANDOFF =
  'Answer each finding of the review under it (Answer: Taken · <what changed>, Answer: Kept · <why>, or Answer: Ask · <the question> for one only the person can decide), then open the Plan gate again. A finding marked `Panel: all` is backed by every reviewer: answer it Taken, or Ask and put the question to the person; Kept settles it only after they picked the question\'s keep choice (`"kind": "keep"`); after the change choice take it, and after their own typed words take it or ask again with the two choices.'

/** What to do about findings every reviewer backs that the planner kept on its own; "" when none. */
export function unanimousKeptLine(numbers: readonly number[]): string {
  if (numbers.length === 0) return ""
  const which =
    numbers.length === 1 ? `Finding ${numbers[0]} is` : `Findings ${numbers.join(", ")} are`
  return ` ${which} backed by every reviewer and cannot be kept without the person: answer Taken, or Answer: Ask · <the question> and ask them. Kept counts once they picked that question's keep choice ("kind": "keep", "settles": ["plan:finding:<n>"]); after the change choice take the finding, and after their own typed words take it or ask again with the two choices.`
}

/** A finished Plan review returns to its planner, rather than creating human decision cards. */
export async function planReviewWork(ctx: Ctx, task: Task) {
  const run = await readRun(ctx, task, "plan")
  if (run === null || run.state === "running") return null
  const file = reviewFile(task, "plan")
  const text = (await ctx.fs.exists(file)) ? await ctx.fs.readFile(file) : ""
  const found = run.state === "done" ? reviewFindings(text) : []
  const answers = found.some((f) => f.stance === "kept" && f.panel?.backing === "all")
    ? await readComments(ctx, task)
    : []
  const keptByPerson = (n: number) =>
    answers.findLast((c) => c.item === `plan:finding:${n}` && c.kind !== undefined)?.kind === "keep"
  const unanimousKept = found.flatMap((finding, index) =>
    finding.stance === "kept" && finding.panel?.backing === "all" && !keptByPerson(index + 1)
      ? [index + 1]
      : [],
  )
  const pending = found.filter(
    (finding, index) =>
      (finding.stance !== "taken" && finding.stance !== "kept") ||
      unanimousKept.includes(index + 1),
  )
  return { run, file, pending, unanimousKept }
}

/** Who reviews, as a sentence's subject: a panel's name is a list, so the sentence is about the panel. */
export const reviewerOf = (run: Pick<ReviewRun, "name" | "panel">): string =>
  run.panel !== undefined ? `The panel (${run.name})` : run.name

/** Why a review that did not complete did not, in plain words. */
export const reasonOf = (run: Pick<ReviewRun, "name" | "reason">): string =>
  run.reason ?? `${run.name} stopped before it answered`

/** The one plain line a review that could not run puts on the page and in the agent's reply. */
export function couldNotRunLine(run: Pick<ReviewRun, "point" | "name" | "reason">): string {
  const what = run.point === "plan" ? "The Plan review" : "The second opinion on the change"
  return `${what} could not run: ${reasonOf(run)}`
}

/**
 * What a gate's reply starts with when its review could not run (D19), so the agent tells the
 * person before anything else; nothing for a review in any other state.
 */
export function couldNotRunLead(
  review: Pick<ReviewRun, "state" | "point" | "name" | "reason"> | null | undefined,
): string {
  return review?.state === "failed"
    ? `${couldNotRunLine(review)}. Tell the person so in one plain line before anything else: ` +
        "the page says it too, and the details are in `reviews[0].file`. "
    : ""
}

function statusForRun(run: ReviewRun, who: string): string {
  if (run.state === "running") return `${who} is reviewing`
  if (run.state === "done") return `${who}'s review is in`
  return `${who}'s review ${run.state === "timed_out" ? "timed out" : "did not complete"}`
}

function instructionsForRun(
  run: ReviewRun,
  status: string,
  file: string,
  outside: boolean,
): string {
  if (run.state === "running") {
    // The Plan is read beside its review: its gate opens first, with Approve locked.
    const gateFirst =
      run.point === "plan"
        ? " Open the Plan gate first if it is not open (`qualitylayer gate open plan`), so the person can read while it runs."
        : ""
    // Outside the App nothing wakes an ended turn: the session waits for the review itself.
    return outside
      ? `${status} in the background.${gateFirst} ${gateFirst ? "Then run" : "Run"} \`${GATE_WAIT}\`: it returns when the review finishes.`
      : `${status} in the background.${gateFirst} QualityLayer wakes this session when it finishes (you can also check \`qualitylayer next\`, which returns immediately).`
  }
  if (run.state === "done") {
    const ask =
      run.panel !== undefined
        ? ", or Answer: Ask · <the question> for one only the person can decide"
        : ""
    return `${status}: answer each finding in ${file} with Answer: Taken · <what changed> or Answer: Kept · <why>${ask}.`
  }
  const lead = run.state === "failed" ? couldNotRunLine(run) : status
  return `${lead}; the second opinion is advice, not an approval. Details: ${file}.`
}

/** `outside`: the session runs outside the App (`outsideApp`), so it waits with `gate wait`. */
export function handleOf(
  task: Pick<Task, "dir"> & Partial<Pick<Task, "stage">>,
  run: ReviewRun,
  outside = false,
): ReviewHandle {
  const file = reviewFile(task, run.point)
  const wait = outside ? GATE_WAIT : "qualitylayer next"
  const status = statusForRun(run, reviewerOf(run))
  const instructions = instructionsForRun(run, status, file, outside)
  return {
    point: run.point,
    by: run.by,
    name: run.name,
    model: run.model,
    state: run.state,
    file,
    wait,
    started: run.started,
    status,
    instructions,
    ...(run.state === "failed" ? { reason: reasonOf(run) } : {}),
    ...(run.kind !== undefined ? { kind: run.kind } : {}),
    ...(run.why !== undefined ? { why: run.why } : {}),
  }
}

/** "Approve unlocks when the Codex review is in (running 4:12)", or once the agent has read it. */
export function lockReason(run: ReviewRun, now: number): string {
  const whose = run.panel !== undefined ? "panel's" : run.name
  if (run.state !== "running") {
    return `Approve unlocks when the agent has read the ${whose} review and opened the gate again`
  }
  const seconds = Math.max(0, Math.floor((now - run.started) / 1000))
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
  return run.panel !== undefined
    ? `Approve unlocks when the panel's review is in (round ${run.panel.round} of 2, running ${clock})`
    : `Approve unlocks when the ${run.name} review is in (running ${clock})`
}
