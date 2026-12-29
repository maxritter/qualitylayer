// Everything the person decided on a task, for the line above a stop's page: the questions they
// answered, and what an older Plan only kept as words. An answer can be changed until an approval was
// given on it.

import { isPlaceQuestion } from "../../../core/task/place-question.ts"
import type { AnsweredQuestion } from "../../../core/task/question.ts"
import type { TaskDetail } from "../../api.ts"

export type DecidedRow = {
  key: string
  question: string
  answer: string
  /** What Change opens: the question's choices again. */
  change?: AnsweredQuestion
}

/** When the person last approved something: what they answered before stands under that approval. */
export function sealedAt(task: Pick<TaskDetail, "factoryRun" | "gate">): number {
  const gates = task.factoryRun?.attempts.flatMap((attempt) => attempt.gates) ?? []
  const approvals = gates
    .filter((gate) => gate.state === "approved")
    .map((gate) => gate.decidedAt ?? 0)
  const last = task.gate?.decision === "approved" ? (task.gate.decided ?? 0) : 0
  return Math.max(0, last, ...approvals)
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
      ...(last.at > sealed ? { change: last } : {}),
    }))

/** Until version 17: a task whose questions were answered before the App kept them: the document's own rows. */
const keptRows = (task: TaskDetail): DecidedRow[] =>
  (task.parts?.plan?.decided ?? []).flatMap(({ what, answer }, at) =>
    isPlaceQuestion({ question: what }) ? [] : [{ key: `kept:${at}`, question: what, answer }],
  )

export function decidedRows(task: TaskDetail, open: boolean): DecidedRow[] {
  const asked = questionRows(task, sealedAt(task))
  const known = new Set(asked.map((row) => row.question.trim()))
  const others = keptRows(task).filter((row) => {
    const question = row.question.trim()
    const fresh = !known.has(question)
    known.add(question)
    return fresh
  })
  const rows = [...asked, ...others]
  return open ? rows : rows.map(({ change: _sealed, ...row }) => row)
}
