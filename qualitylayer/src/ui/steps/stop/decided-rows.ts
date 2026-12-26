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

/** The questions they answered, the newest first. */
const questionRows = (task: TaskDetail, sealed: number): DecidedRow[] =>
  (task.answeredQuestions ?? [])
    .filter((each) => !isPlaceQuestion(each))
    .toSorted((a, b) => b.number - a.number)
    .map((last) => ({
      key: `question:${last.number}`,
      question: last.question,
      answer: last.choice,
      ...(last.at > sealed ? { change: { kind: "question", last } } : {}),
    }))

/** The Plan's own calls that have an answer. */
const callRows = (task: TaskDetail, answers: Answers, sealed: number): DecidedRow[] =>
  flattenItems(task.items ?? []).flatMap((item): DecidedRow[] => {
    if (item.step !== "plan" || item.call === undefined) return []
    const answer = answerOf(item, answers)
    if (answer === null) return []
    const row = { key: item.id, question: item.what, answer }
    return [sealed === 0 ? { ...row, change: { kind: "call", id: item.id } } : row]
  })

/** A task whose questions were answered before the App kept them: the document's own rows. */
const keptRows = (task: TaskDetail): DecidedRow[] =>
  (task.parts?.plan?.decided ?? []).flatMap(({ what, answer }, at) =>
    isPlaceQuestion({ question: what }) ? [] : [{ key: `kept:${at}`, question: what, answer }],
  )

export function decidedRows(task: TaskDetail, answers: Answers, open: boolean): DecidedRow[] {
  const sealed = sealedAt(task)
  const asked = questionRows(task, sealed)
  const known = new Set(asked.map((row) => row.question.trim()))
  const others = [...callRows(task, answers, sealed), ...keptRows(task)].filter((row) => {
    const question = row.question.trim()
    const fresh = !known.has(question)
    known.add(question)
    return fresh
  })
  const rows = [...asked, ...others]
  return open ? rows : rows.map(({ change: _sealed, ...row }) => row)
}
