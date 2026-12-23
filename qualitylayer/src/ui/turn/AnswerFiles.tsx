import type { AnsweredQuestion } from "../../core/task/question.ts"
import { Attachments } from "../docs/Attachments.tsx"

/** Where the browser reads a file of an answer. */
export const answerFileUrl = (
  taskId: string,
  answer: Pick<AnsweredQuestion, "id" | "at">,
  name: string,
) =>
  `/api/tasks/${encodeURIComponent(taskId)}/interaction/turn/attachment?${new URLSearchParams({ id: answer.id ?? "", at: String(answer.at), name })}`

export function AnswerFiles({
  taskId,
  answer,
}: {
  taskId?: string
  answer: Pick<AnsweredQuestion, "id" | "at" | "files">
}) {
  if (!answer.files?.length) return null
  return (
    <Attachments
      files={answer.files.map((file) => ({
        name: file.name,
        type: file.type,
        size: file.size,
        url: taskId && answer.id ? answerFileUrl(taskId, answer, file.name) : null,
      }))}
    />
  )
}
