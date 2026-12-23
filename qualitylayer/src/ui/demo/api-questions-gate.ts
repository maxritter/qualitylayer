// Question answering and answer editing logic for the demo API (api.ts).

import { type Item, openCount } from "../../core/items.ts"
import { needsOf } from "../../core/needs.ts"
import type { Question } from "../../core/task/question.ts"
import { recommendedIndices, recommendedLabel } from "../../interaction/question-recommendations.ts"
import type { Api, TaskDetail } from "../api.ts"
import type { StoryPath } from "./story-path.ts"
import { advanceBatch } from "./task/batch.ts"
import { TASK_FILES } from "./task/documents.ts"
import { demoMore, demoMulti } from "./task/question-more.ts"

type AnswerBody = Parameters<Api["answerQuestion"]>[1]

function answerLabelFor(open: Question, body: AnswerBody): string {
  if ("choices" in body) return body.choices.map((i) => open.choices[i]?.label ?? "").join(" + ")
  if ("choice" in body) return open.choices[body.choice]?.label ?? ""
  if ("text" in body) return body.text
  return recommendedLabel(open)
}

function buildAnsweredRecord(open: Question, body: AnswerBody, label: string) {
  const hasMultiPick =
    "choices" in body || ("unsure" in body && open.multi === true && open.recommendedChoices)
  const picked = "choices" in body ? body.choices : recommendedIndices(open)
  return {
    id: open.id,
    question: open.question,
    number: open.number,
    choice: label,
    at: Date.now(),
    via: "app" as const,
    choices: open.choices.map((c) => c.label),
    recommended: open.recommended,
    ...(open.recommendedChoices ? { recommendedChoices: open.recommendedChoices } : {}),
    ...(open.multi === true && open.gate === undefined ? { multi: true as const } : {}),
    ...("unsure" in body ? { kind: "unsure" as const } : {}),
    ...(hasMultiPick
      ? { picked, pickedLabels: picked.map((i) => open.choices[i]?.label ?? "") }
      : {}),
  }
}

function settleCallItem(
  task: TaskDetail,
  open: Question,
  body: AnswerBody,
  label: string,
  at: number,
): void {
  const call = task.items?.find((item) => item.id === open.item && item.call !== undefined)
  if (!call) return
  const kind = "choice" in body ? open.choices[body.choice]?.kind : "change"
  const note = "choice" in body ? (body.choice === 0 ? "A" : "B") : label
  task.items = task.items?.map(
    (item): Item =>
      item.id === call.id
        ? { ...item, state: "settled", answer: { kind: kind ?? "agree", note, at } }
        : item,
  )
  if (kind === "change") {
    task.comments.push({
      id: `demo-call-${open.id}`,
      doc: open.gate ?? TASK_FILES.plan,
      quote: call.what,
      remark: note,
      kind: "change",
      item: call.id,
      seen: call.digest,
      created: at,
    })
  }
  task.openItems = openCount(task.items ?? [])
  task.needs = needsOf(task.items ?? [])
}

export function handleAnswerQuestion(
  task: TaskDetail,
  body: AnswerBody,
  onChange: () => void,
  path: Pick<StoryPath, "answered">,
) {
  const open = task.question
  if (open == null || open.id !== body.id) throw new Error("That question is not open any more")
  if ("more" in body) {
    const asked = demoMore(task, open, body.more.request, onChange)
    onChange()
    return { more: asked }
  }
  const label = answerLabelFor(open, body)
  const answered = buildAnsweredRecord(open, body, label)
  task.answeredQuestions = [...(task.answeredQuestions ?? []), answered]
  settleCallItem(task, open, body, label, answered.at)
  task.question = null
  advanceBatch(task, open.id, label)
  const asked = (task.items ?? []).findIndex((i) => i.kind === "question" && i.state === "open")
  if (asked >= 0) {
    task.items = (task.items ?? []).filter((_, at) => at !== asked)
    task.openItems = openCount(task.items)
  }
  demoMulti(task)
  path.answered(task)
  onChange()
  return { answered }
}

type ChangeAnswerBody = Parameters<Api["changeAnswer"]>[1]

export function handleChangeAnswer(task: TaskDetail, body: ChangeAnswerBody, onChange: () => void) {
  const all = task.answeredQuestions ?? []
  const at = all.findLastIndex((a) => a.number === body.number)
  const entry = all[at]
  if (entry === undefined) throw new Error("That question has no answer to change")
  const { picked: _picked, pickedLabels: _labels, note: _note, ...rest } = entry
  const picks = [
    ...(body.choices ?? (entry.multi === true && body.choice !== undefined ? [body.choice] : [])),
  ].sort((x, y) => x - y)
  const words = body.text?.trim() ?? ""
  const named = picks.map((i) => entry.choices?.[i] ?? "")
  const choice =
    picks.length > 0
      ? [...named, ...(words !== "" ? [words] : [])].join(" + ")
      : body.choice !== undefined
        ? (entry.choices?.[body.choice] ?? entry.choice)
        : (body.text ?? "")
  const updated = {
    ...rest,
    choice,
    ...(picks.length > 0
      ? { picked: picks, pickedLabels: named, ...(words !== "" ? { note: words } : {}) }
      : {}),
  }
  task.answeredQuestions = all.map((a, i) => (i === at ? updated : a))
  if (task.batch != null) {
    task.batch = {
      ...task.batch,
      members: task.batch.members.map((m) => (m.id === entry.id ? { ...m, answer: choice } : m)),
    }
  }
  onChange()
  return { answered: task.answeredQuestions[at] }
}
