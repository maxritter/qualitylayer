// Helper-agent answering and comment-status sync for demo document threads (api-docs-threads.ts).

import type { Comment, TaskDetail } from "../api.ts"
import { tellsPayments } from "./story-place.ts"
import { TASK_FILES } from "./task/documents.ts"
import { taskDocument } from "./task/index.ts"
import { stepPage } from "./task/page.ts"
import { WAIT_SENTENCE } from "./task/plan.ts"
import { redrawWithWaitLimit } from "./task/stops.ts"
import { asksForWaitLimit, WAIT_LIMIT_ANSWER } from "./wait-limit-request.ts"

export const DEMO_PICK_MS = 12_000

/** The person asked for a wait limit: the agreement says so and the page is drawn again, the earlier one kept. */
export function foldInWaitLimit(task: TaskDetail): void {
  task.pages = task.pages?.map((page) =>
    page.step === "plan" ? stepPage("plan", taskDocument(TASK_FILES.plan) ?? page.body) : page,
  )
  redrawWithWaitLimit(task)
}

function helperAnswerFor(task: { id: string }, remark: string): string {
  if (!tellsPayments(task.id))
    return "Yes. The Google ID token carries the name, so the app reads it from there and does not call the profile API."
  if (/restart|crash|worker stops/i.test(remark))
    return "The key is in the database before the bank hears of it. After a crash the next worker finds the key and asks the bank about it, so nothing is charged again. I've added that to the Plan's first decision."
  return "Noted in the Plan. I fold it in before you approve, and your review shows where it changed."
}

export function syncAnswering(task: TaskDetail): void {
  const open = task.comments.filter(
    (c) =>
      c.id.startsWith("demo-thread-") &&
      c.answer === undefined &&
      c.resolved === undefined &&
      c.for !== "person",
  )
  task.answering =
    open.length === 0
      ? null
      : {
          helper: open.some((c) => c.answeredBy === "helper")
            ? { name: "Sonnet 5.6", model: "sonnet-5.6", started: Date.now() }
            : null,
          waiting: open.length,
          since: Math.min(...open.map((c) => c.created)),
        }
}

function patchComment(task: TaskDetail, id: string, patch: Partial<Comment>, onChange: () => void) {
  task.comments = task.comments.map((c) => (c.id === id ? { ...c, ...patch } : c))
  syncAnswering(task)
  onChange()
}

export function scheduleHelperAnswer(
  task: TaskDetail,
  id: string,
  after: number,
  onChange: () => void,
): void {
  patchComment(task, id, { answeredBy: "helper", delivered: true, pickedAt: Date.now() }, onChange)
  setTimeout(() => {
    const c = task.comments.find((entry) => entry.id === id)
    if (!c || c.answer !== undefined || c.resolved !== undefined) return
    if (tellsPayments(task.id) && (c.quote === WAIT_SENTENCE || asksForWaitLimit(c.remark))) {
      foldInWaitLimit(task)
      patchComment(
        task,
        id,
        { answer: WAIT_LIMIT_ANSWER, answered: Date.now(), changed: true },
        onChange,
      )
      return
    }
    patchComment(
      task,
      id,
      { answer: helperAnswerFor(task, c.remark), answered: Date.now() },
      onChange,
    )
  }, after)
}
