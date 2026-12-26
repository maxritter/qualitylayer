// The open questions of a Plan with the answer each one recommends, as the review shows them.

import { useEffect, useState } from "react"
import { recommendedLabel } from "../../../interaction/question-recommendations.ts"
import type { TaskDetail } from "../../api.ts"
import type { useTurnSnapshot } from "../../turn/projection.ts"

type Turn = ReturnType<typeof useTurnSnapshot>
export type RecommendationRow = {
  id: string
  text: string
  label: string
  revision: string | undefined
}

/** The batch's members nobody has answered, in the order of the server's next-question cursor. */
export const openMembers = (task: TaskDetail) =>
  task.batch?.members.filter((m) => m.answer === undefined) ?? []

export function useRecommendationRows(task: TaskDetail, turn: Turn): RecommendationRow[] {
  const questions =
    turn?.questions.filter((q) => !q.gate && !q.choices.some((c) => c.confirm)) ?? []
  // Older cards expose just the focused question. Reuse answers the person has already reviewed in this batch.
  const [seen, setSeen] = useState<Record<string, string>>({})
  const key = (id: string, text: string) => JSON.stringify([task.id, task.batch?.id, id, text])
  const current = task.question
  const activeKey = current && task.batch ? key(current.id, current.question) : null
  const activeLabel = current ? recommendedLabel(current) : ""
  useEffect(() => {
    if (activeKey && activeLabel) setSeen((old) => ({ ...old, [activeKey]: activeLabel }))
  }, [activeKey, activeLabel])
  if (turn?.batch)
    return questions.map((q) => ({
      id: q.id,
      text: q.question,
      label: recommendedLabel(q),
      revision: q.revision,
    }))
  return openMembers(task).map(({ id, text }) => {
    const question = questions.find((q) => q.id === id) ?? (current?.id === id ? current : null)
    const label = question ? recommendedLabel(question) : (seen[key(id, text)] ?? "")
    return { id, text, label, revision: question?.revision }
  })
}
