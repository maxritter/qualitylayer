import { join } from "node:path"
import { answeredQuestions, openQuestion, projectedQuestion } from "../core/task/question.ts"
import { batchAnswersToChange, batchReceipts, readBatch } from "../core/task/question-batch.ts"
import { nativeQuestionPresentation } from "../core/task/question-presentation.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, ok } from "../ctx.ts"
import type { TurnSnapshot } from "../interaction/contracts.ts"
import { locate, type TaskDetail } from "./api.ts"
import type { InteractionRoute } from "./interaction-route.ts"
import { handleBatchPostAction, turnBad, turnResponse } from "./interaction-turn-batch.ts"
import {
  actionableItems,
  commentReceipts,
  handleTurnItemPost,
  handleTurnItemsAgreePost,
} from "./interaction-turn-items.ts"
import { answerFileResponse, readAnswerRequest } from "./question-files.ts"

async function snapshot(ctx: Ctx, task: Task, items: TurnSnapshot["items"]): Promise<TurnSnapshot> {
  const batch = await readBatch(ctx, task)
  const singleton = await openQuestion(ctx, task)
  items = await actionableItems(ctx, task, items)
  const questions = [
    ...(batch?.questions ?? []),
    ...(singleton && !batch?.questions.some((q) => q.id === singleton.id) ? [singleton] : []),
  ]
  const { changeable, withdrawn } =
    task.stage === "plan"
      ? await batchAnswersToChange(ctx, task)
      : { changeable: [], withdrawn: [] }
  return {
    batch,
    questions: questions.map(projectedQuestion),
    ...(changeable.length ? { changeable: changeable.map(projectedQuestion) } : {}),
    ...(withdrawn.length ? { withdrawn } : {}),
    ...(questions.length
      ? { nativeQuestions: await nativeQuestionPresentation(ctx, task, questions) }
      : {}),
    answered: (await answeredQuestions(ctx, task)).filter((a) => !a.reopened),
    links: batch?.links ?? [],
    items,
    receipts: [...(await batchReceipts(ctx, task)), ...(await commentReceipts(ctx, task))],
  }
}

export async function turnSnapshot(task: TaskDetail, ctx: Ctx): Promise<TurnSnapshot> {
  const found = await locate(ctx, task.id)
  return found.ok
    ? snapshot(ctx, found.data.task, task.items ?? [])
    : {
        batch: null,
        questions: task.question ? [task.question] : [],
        answered: task.answeredQuestions ?? [],
        links: [],
        items: task.items ?? [],
        receipts: [],
      }
}

async function handleTurnGet(
  ctx: Ctx,
  task: Task,
  action: string | undefined,
  request: Request,
): Promise<Response | null> {
  if (request.method !== "GET") return null
  if (action === "attachment")
    return answerFileResponse(ctx, task, await answeredQuestions(ctx, task), request)
  if (action === "snapshot") return turnResponse(ok({ turn: await snapshot(ctx, task, []) }))
  if (action === "receipts") {
    return turnResponse(
      ok({
        receipts: [...(await batchReceipts(ctx, task)), ...(await commentReceipts(ctx, task))],
      }),
    )
  }
  return null
}

async function dispatchTurnPostAction(
  ctx: Ctx,
  task: Task,
  action: string | undefined,
  input: {
    body: Record<string, unknown>
    files: import("../core/interaction-docs/attachments.ts").Incoming[]
  },
): Promise<Response> {
  const batchReply = await handleBatchPostAction(ctx, task, action, input)
  if (batchReply) return batchReply
  if (action === "item") return handleTurnItemPost(ctx, task, input.body, input.files)
  if (action === "items") return handleTurnItemsAgreePost(ctx, task, input.body)
  return new Response("not found", { status: 404 })
}

async function handleTurnPost(
  ctx: Ctx,
  task: Task,
  action: string | undefined,
  request: Request,
): Promise<Response> {
  if (await ctx.fs.exists(join(task.runtimeDir, "archived.json")))
    return turnResponse(turnBad("Restore this archived task before answering."))
  const parsed = await readAnswerRequest(request)
  if (!parsed.ok) return turnResponse(parsed)
  if (parsed.data.files.length && action !== "answer" && action !== "item")
    return turnResponse(turnBad("Attach files when sending an answer."))
  return dispatchTurnPostAction(ctx, task, action, parsed.data)
}

export const turnRoute: InteractionRoute = async (ctx, id, path, request) => {
  if (path[0] !== "turn") return null
  if (!id) return turnResponse(turnBad("a turn belongs to a task"))
  const found = await locate(ctx, id)
  if (!found.ok) return turnResponse(found)
  const { task } = found.data
  if (request.method === "POST") return handleTurnPost(ctx, task, path[1], request)
  return (
    (await handleTurnGet(ctx, task, path[1], request)) ??
    new Response("method not allowed", { status: 405 })
  )
}
