import { randomUUID } from "node:crypto"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { type AnswerUpload, withAnswerFiles } from "./answer-files.ts"
import { terminalTaskFor } from "./chat-questions.ts"
import { currentOwnerRequest } from "./owner-request.ts"
import { answerQuestion, openQuestion, type Question, questionRevision } from "./question.ts"
import { applyGateChoice, applyNeedChoice } from "./question-app-effects.ts"
import type { AppAnswer, AppAnswered, HomeHost } from "./question-app-parse.ts"
import { askedInAgent } from "./sides.ts"
import type { Task } from "./store.ts"

function matchesOpenSnapshot(current: Question, open: Question, expected?: Question): boolean {
  if (
    current.id !== open.id ||
    current.asked !== open.asked ||
    current.question !== open.question ||
    current.gateId !== open.gateId
  )
    return false
  if (!expected) return true
  return (
    current.asked === expected.asked &&
    current.question === expected.question &&
    current.gateId === expected.gateId &&
    current.found?.at === expected.found?.at
  )
}

async function checkChatSessionBound(
  ctx: Ctx,
  task: Task | HomeHost,
  open: Question,
  options: AnswerUpload & { expected?: Question },
): Promise<boolean> {
  if (options.via !== "chat" || !("answers" in task) || !askedInAgent(task, [open])) return true
  const session = options.expected?.session
  if (!session) return true
  return (await terminalTaskFor(ctx, session))?.runtimeDir === task.runtimeDir
}

async function validateCurrentOwnerRequest(
  ctx: Ctx,
  task: Task | HomeHost,
  current: Question,
  answer: Exclude<AppAnswer, { more: { request: string } }>,
): Promise<Result<void>> {
  if (!current.ownerRequest) return ok(undefined)
  if (!("stage" in task) || !(await currentOwnerRequest(ctx, task, current.ownerRequest)))
    return err({
      code: "bad_args",
      message: "That owner request changed. Read the current Verify request.",
    })
  if (current.ownerRequest.kind === "budget" && !("choice" in answer))
    return err({ code: "bad_args", message: "Confirm one of the budget choices." })
  return ok(undefined)
}

async function recordClosedAppAnswer(
  ctx: Ctx,
  task: Task | HomeHost,
  params: {
    open: Question
    answer: Exclude<AppAnswer, { more: { request: string } }>
    words: string
    options: AnswerUpload & { expected?: Question; note?: string }
    files?: Awaited<Parameters<Parameters<typeof withAnswerFiles>[3]>[0]>
  },
): Promise<Result<AppAnswered>> {
  const { open, answer, words, options, files } = params
  const originReceipt = open.gate ? randomUUID() : undefined
  const needResult = await applyNeedChoice(ctx, task, open, words)
  if (!needResult.ok) return needResult
  const gateResult = await applyGateChoice(ctx, task, {
    open,
    words,
    options,
    typed: options.via === "chat" && "text" in answer,
    originReceipt: originReceipt ?? "",
  })
  if (!gateResult.ok) return gateResult
  const closed = await answerQuestion(
    ctx,
    task,
    "choice" in answer ? String(answer.choice + 1) : words,
    {
      via: options.via ?? "app",
      open,
      literalWords: "text" in answer,
      ...(options.note?.trim() ? { note: options.note.trim() } : {}),
      ...("choices" in answer ? { picks: answer.choices } : {}),
      held: true,
      ...(files ? { files } : {}),
      ...(originReceipt ? { originReceipt } : {}),
      ...("unsure" in answer ? { unsure: true } : {}),
    },
  )
  if (!closed.ok) return closed
  return closed.data.entry === undefined
    ? err({ code: "bad_args", message: "that question is not the one waiting any more" })
    : ok({ answered: closed.data.entry })
}

export async function applyLockedAppAnswer(
  ctx: Ctx,
  task: Task | HomeHost,
  params: {
    open: Question
    answer: Exclude<AppAnswer, { more: { request: string } }>
    words: string
    options: AnswerUpload & { expected?: Question; note?: string }
    recordedAnswer: () => Promise<Result<AppAnswered>>
  },
): Promise<Result<AppAnswered>> {
  const { open, answer, words, options, recordedAnswer } = params
  if (!(await checkChatSessionBound(ctx, task, open, options)))
    return err({
      code: "bad_args",
      message: "that session is no longer bound to this Terminal task",
    })
  const current = await openQuestion(ctx, task)
  const revisionMismatch =
    answer.revision !== undefined &&
    current !== null &&
    questionRevision(current) !== answer.revision
  if (!current || revisionMismatch || !matchesOpenSnapshot(current, open, options.expected))
    return recordedAnswer()
  const ownerCheck = await validateCurrentOwnerRequest(ctx, task, current, answer)
  if (!ownerCheck.ok) return ownerCheck
  return withAnswerFiles(ctx, task, options, (files) =>
    recordClosedAppAnswer(ctx, task, { open, answer, words, options, files }),
  )
}
