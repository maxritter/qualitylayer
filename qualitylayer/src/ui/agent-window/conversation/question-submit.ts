// Sends one step of the agent's own question, and moves on once the agent took it.

import type { PickerResult } from "../../../core/conversation/codex-picker.ts"
import type { ConversationQuestion } from "../../../core/conversation/types.ts"
import {
  answerPayload,
  fileUploadProblem,
  type NativeAnswer,
  type NativeAnswerUpload,
  type Picks,
  type QuestionComposer,
} from "./question-helpers.ts"

function handleDeliveredResult(options: {
  result: PickerResult
  upload: NativeAnswerUpload | undefined
  composer: QuestionComposer
  question: ConversationQuestion
  at: number
  setAt: (next: number) => void
  setStatus: (status: PickerResult["status"] | undefined) => void
  complete: () => void
}) {
  const { result, upload, composer, question, at, setAt, setStatus, complete } = options
  const accepted = result.status === "submitted" || result.status === "confirmed"
  if (accepted) {
    if (upload && composer.accepted) composer.accepted(upload.draft)
    else composer.change("")
  }
  if (accepted && question.agent === "codex" && at < question.questions.length - 1) {
    setAt(at + 1)
    if (!upload) composer.change("")
    setStatus(undefined)
  } else if (result.status === "confirmed") {
    complete()
  }
}

type SubmitContext = {
  question: ConversationQuestion
  at: number
  setAt: (next: number) => void
  show: (next: number, held?: Record<string, Picks>) => void
  picks: Record<string, Picks>
  setPicks: (next: Record<string, Picks>, clearText?: boolean) => void
  currentQuestion: { current: string | undefined }
  composer: QuestionComposer
  files: readonly File[]
  locked: boolean
  ready: boolean
  current: Picks | undefined
  deliver: (payload: NativeAnswer, upload?: NativeAnswerUpload) => Promise<PickerResult | undefined>
  setStatus: (status: PickerResult["status"] | undefined) => void
  setProblem: (problem: string | undefined) => void
  complete: () => void
}

export async function submitQuestionStep(ctx: SubmitContext): Promise<void> {
  const q = ctx.question.questions[ctx.at]
  if (!q || ctx.locked || !ctx.ready || !ctx.current) return
  const uploadIssue = fileUploadProblem(
    ctx.files,
    ctx.composer.draftId,
    ctx.composer.nativeQuestionId,
    ctx.question.id,
  )
  if (uploadIssue) {
    ctx.setProblem(uploadIssue)
    return
  }
  const all = { ...ctx.picks, [q.id]: ctx.current }
  ctx.setPicks(all)
  if (ctx.question.agent === "claude-code" && ctx.at < ctx.question.questions.length - 1) {
    ctx.show(ctx.at + 1, all)
    return
  }
  try {
    const upload =
      ctx.files.length && ctx.composer.draftId
        ? { draft: ctx.composer.draftId, files: ctx.files }
        : undefined
    const result = await ctx.deliver(answerPayload(ctx.question, q, all), upload)
    if (!result || ctx.currentQuestion.current !== ctx.question.id) return
    handleDeliveredResult({
      result,
      upload,
      composer: ctx.composer,
      question: ctx.question,
      at: ctx.at,
      setAt: ctx.setAt,
      setStatus: ctx.setStatus,
      complete: ctx.complete,
    })
  } catch (error) {
    ctx.setProblem(
      error instanceof Error ? error.message : "Could not send. Your answer is kept; try again.",
    )
  }
}
