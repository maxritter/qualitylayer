// Helper-agent answering and comment-status sync for demo document threads (api-docs-threads.ts).

import type { Comment, TaskDetail } from "../api.ts"
import { asksForCap, CAP_ANSWER } from "./cap-request.ts"
import { tellsBilling } from "./story-place.ts"
import { TASK_FILES } from "./task/documents.ts"
import { taskDocument } from "./task/index.ts"
import { stepPage } from "./task/page.ts"
import { ALERT_SENTENCE } from "./task/plan.ts"
import { redrawWithCap } from "./task/stops.ts"

export const DEMO_PICK_MS = 12_000

/** The person asked for a cap: the agreement says so and the page is drawn again, the earlier one kept. */
export function foldInCap(task: TaskDetail): void {
  task.pages = task.pages?.map((page) =>
    page.step === "plan" ? stepPage("plan", taskDocument(TASK_FILES.plan) ?? page.body) : page,
  )
  redrawWithCap(task)
}

function helperAnswerFor(task: { id: string }, remark: string): string {
  if (!tellsBilling(task.id))
    return "Yes. The Google ID token carries the name, so the app reads it from there and does not call the profile API."
  if (/restart|crash|open window/i.test(remark))
    return "On a restart the aggregator replays the open window from Kafka's last committed offset. The ledger writes each window once per key, so the replay never counts twice. I've added that to the Plan's second decision."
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
    if (tellsBilling(task.id) && (c.quote === ALERT_SENTENCE || asksForCap(c.remark))) {
      foldInCap(task)
      patchComment(task, id, { answer: CAP_ANSWER, answered: Date.now(), changed: true }, onChange)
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
