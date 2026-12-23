// Everything the person decided on a task, for the line above a stop's page: the questions they
// answered, the Plan's own calls, and what an older Plan only kept as words. An answer can be changed
// until an approval was given on it.

import { answerLabel, flattenItems, type Item, type ItemAnswer } from "../../../core/items.ts"
import { isPlaceQuestion } from "../../../core/task/place-question.ts"
import type { AnsweredQuestion } from "../../../core/task/question.ts"
import type { TaskDetail } from "../../api.ts"

export type DecidedRow = {
  key: string
  question: string
  answer: string
  /** What Change opens: the question's choices again, or the Plan's call. */
  change?: { kind: "question"; last: AnsweredQuestion } | { kind: "call"; id: string }
}

type Answers = Readonly<Record<string, ItemAnswer>>

/** When the person last approved something: what they answered before stands under that approval. */
export function sealedAt(task: Pick<TaskDetail, "factoryRun" | "gate">): number {
  const gates = task.factoryRun?.attempts.flatMap((attempt) => attempt.gates) ?? []
  const approvals = gates
    .filter((gate) => gate.state === "approved")
    .map((gate) => gate.decidedAt ?? 0)
  const last = task.gate?.decision === "approved" ? (task.gate.decided ?? 0) : 0
  return Math.max(0, last, ...approvals)
}

/** A Plan call with the answer picked here, or given; null while it is open. */
function answerOf(item: Item, answers: Answers): string | null {
  const given = answers[item.id] ?? (item.state === "open" ? undefined : item.answer)
  if (given === undefined) return null
  return given.note ?? answerLabel(given.kind, item.family, item.answers.labels)
}

export function decidedRows(task: TaskDetail, answers: Answers, open: boolean): DecidedRow[] {
  const sealed = sealedAt(task)
  const changes = (change: DecidedRow["change"]) => (open && change ? { change } : {})
  const rows: DecidedRow[] = (task.answeredQuestions ?? [])
    .filter((each) => !isPlaceQuestion(each))
    .toSorted((a, b) => b.number - a.number)
    .map((last) => ({
      key: `question:${last.number}`,
      question: last.question,
      answer: last.choice,
      ...changes(last.at > sealed ? { kind: "question", last } : undefined),
    }))
  const known = new Set(rows.map((row) => row.question.trim()))
  const add = (row: DecidedRow) => {
    if (known.has(row.question.trim())) return
    known.add(row.question.trim())
    rows.push(row)
  }
  for (const item of flattenItems(task.items ?? [])) {
    if (item.step !== "plan" || item.call === undefined) continue
    const answer = answerOf(item, answers)
    if (answer === null) continue
    add({
      key: item.id,
      question: item.what,
      answer,
      ...changes(sealed === 0 ? { kind: "call", id: item.id } : undefined),
    })
  }
  // A task whose questions were answered before the App kept them: the document's own rows.
  for (const [at, { what, answer }] of (task.parts?.plan?.decided ?? []).entries())
    if (!isPlaceQuestion({ question: what })) add({ key: `kept:${at}`, question: what, answer })
  return rows
}
