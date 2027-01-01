// Draws a task of the demo at another place of its story (`story-path.ts` says which). What the visitor did stays
// theirs; everything else is what that place says, so nothing of the stage before is left standing.

import type { TaskDetail } from "../api.ts"
import { withApproveChoices } from "./approve-choices.ts"
import { bugAt } from "./bug-task.ts"
import type { BugState } from "./items.ts"
import { asReviewTask, DEMO_REVIEW, runningReview } from "./review-only.ts"
import { type Place, placeOf, storyOfTask } from "./story-place.ts"
import { demoTask, type Moment } from "./task/index.ts"
import { hasWaitLimit, tellFrom } from "./task/told.ts"

/** What stays the visitor's own: which task it is, and what they answered and wrote. */
const OWN = [
  "id",
  "slug",
  "title",
  "project",
  "projectName",
  "checkout",
  "dir",
  "created",
  "request",
  "branch",
  "answers",
  "answeredQuestions",
  "comments",
  "archived",
] as const satisfies readonly (keyof TaskDetail)[]

/**
 * A task that has just moved on: what it has reached before keeps its time, what is new happens now, so a build
 * never began before the task did.
 */
function timed(next: TaskDetail, before: readonly Record<string, unknown>[]): TaskDetail {
  const now = Date.now()
  const events = next.events.map((event) => {
    const known = before.find((each) => each.event === event.event && each.to === event.to)
    return { ...event, ts: known?.ts ?? now }
  })
  return { ...next, events }
}

/** The task as it is at another moment: everything that moment does not say is gone. */
function drawAgain(task: TaskDetail, next: TaskDetail): void {
  const own = Object.fromEntries(OWN.filter((key) => key in task).map((key) => [key, task[key]]))
  const agent = placeOf(task.id)?.agent ?? task.session?.agent
  for (const key of Object.keys(task)) Reflect.deleteProperty(task, key)
  Object.assign(task, next, own)
  if (agent !== undefined && task.session) task.session = { ...task.session, agent }
  if (agent !== undefined && task.live?.signals)
    task.live = { ...task.live, signals: { ...task.live.signals, agent } }
}

/** What the person asked for, one note for each comment, while the agents are on it. */
const notesOf = (said: string) =>
  said.split("\n\n").map((what, at) => ({
    id: `sent-${at}`,
    label: "Your comment",
    what,
    state: "picked" as const,
  }))

/** The Plan waits for the approval once more, as it did before the comment. */
export function openPlanAgain(task: TaskDetail): void {
  if (task.gate) task.gate = { ...task.gate, decision: "pending", settled: false }
  if (task.session) task.session = { ...task.session, state: "waiting" }
  const plan = task.stops?.plan
  if (plan) task.stops = { ...task.stops, plan: { ...plan, state: "open" } }
}

/** The planner of a task the visitor started: it asked its questions and waits for the answers. */
export const sessionOf = (
  task: TaskDetail,
  agent: NonNullable<Place["agent"]>,
): TaskDetail["session"] => ({
  agent,
  phase: "plan",
  state: "waiting",
  heartbeat: Date.now(),
  since: Date.now(),
  checkout: task.checkout ?? "",
})

/** The payments task at another moment. The Plan keeps what the person asked of it, through to the result. */
function drawPayments(task: TaskDetail, to: Moment, said?: string): void {
  const waitLimit = to.startsWith("plan-") ? undefined : hasWaitLimit()
  tellFrom(to, waitLimit)
  drawAgain(task, timed(demoTask(to, Date.now(), waitLimit), task.events))
  withApproveChoices(task)
  if (said && task.changesRequested) task.changesRequested.notes = notesOf(said)
}

/** `to` is a moment of the payments task, a state of the bug, or how far a review is. */
export function drawPlace(task: TaskDetail, to: string, said?: string): void {
  const story = storyOfTask(task.id)
  if (story === "bug") {
    Object.assign(task, timed(bugAt(task, to as BugState), task.events))
  } else if (story === "review") {
    const at = to.split("-")[1]
    if (at === undefined) asReviewTask(task, DEMO_REVIEW)
    else runningReview(task, at)
  } else drawPayments(task, to as Moment, said)
}
