import type { Incoming } from "../core/interaction-docs/attachments.ts"
import { projectRuntimeDir } from "../core/paths.ts"
import { withAnswerFiles } from "../core/task/answer-files.ts"
import {
  type AnswerChange,
  answeredQuestions,
  cancelMore,
  changeAnswer,
  openQuestion,
  readHeartbeat,
} from "../core/task/question.ts"
import {
  answerFromApp,
  appAnswerOf,
  type HomeHost,
  homeQuestionDir,
} from "../core/task/question-app.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { listProjects, locate, refuseArchived } from "./api-projects.ts"
import { openChosenPullRequest } from "./api-ship.ts"
import type { HomeQuestion } from "./api-types.ts"
import { refuseAskedThere } from "./one-place.ts"
import { wakeTaskSession } from "./task-wake.ts"

export { postTaskPicker } from "./api-task-picker.ts"

export async function postQuestionAnswer(
  ctx: Ctx,
  id: string,
  body: Record<string, unknown>,
  files: Incoming[] = [],
) {
  const answer = appAnswerOf(body)
  if (answer === null) {
    return err({
      code: "bad_args",
      message: "expected { id, choice | text | more: { request } | unsure: true }",
    })
  }
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const refused = await refuseArchived(ctx, found.data.task, "answering")
  if (!refused.ok) return refused
  const elsewhere = await refuseAskedThere(ctx, found.data.task, answer.id)
  if (!elsewhere.ok) return elsewhere
  const answered = await answerFromApp(ctx, found.data.task, answer, { files })
  if (answered.ok && "answered" in answered.data) await openChosenPullRequest(ctx, found.data.task)
  if (answered.ok) await wakeForAnswer(ctx, found.data.task, answer.id, "more" in answered.data)
  return answered
}

/** The agent ended its turn on the question: its answer, or Tell me more, brings it back. */
async function wakeForAnswer(ctx: Ctx, task: Task, id: string, more: boolean): Promise<void> {
  // A session that waits with `question poll --wait` may have read the answer already.
  const saved = (await answeredQuestions(ctx, task)).findLast((entry) => entry.id === id)
  if (!more && saved?.delivered !== false) return
  await wakeTaskSession(ctx, task, {
    kind: "answers-ready",
    questionIds: [id],
    ...(more ? { more } : {}),
  }).catch(() => {})
}

async function homeHost(ctx: Ctx, projectId: string): Promise<Result<HomeHost>> {
  const project = (await listProjects(ctx)).find((p) => p.id === projectId)
  if (project === undefined) return err({ code: "bad_args", message: "no such project" })
  return ok({ runtimeDir: homeQuestionDir(projectRuntimeDir(ctx, project.id)) })
}

export async function homeQuestions(ctx: Ctx): Promise<HomeQuestion[]> {
  const out: HomeQuestion[] = []
  for (const project of await listProjects(ctx)) {
    const host = { runtimeDir: homeQuestionDir(projectRuntimeDir(ctx, project.id)) }
    if (!(await ctx.fs.exists(host.runtimeDir))) continue
    const question = await openQuestion(ctx, host)
    const answered = (await answeredQuestions(ctx, host)).slice(-1)
    const last = answered[0]
    const recent =
      last !== undefined && (ctx.clock.now() - last.at < 60_000 || last.delivered === false)
    if (question === null && !recent) continue
    out.push({
      project: { id: project.id, name: project.name },
      question,
      questionWait: await readHeartbeat(ctx, host),
      answeredQuestions: answered,
    })
  }
  return out
}

function answerChangeOf(body: Record<string, unknown>): AnswerChange | null {
  const { number, choice, choices, text, id, replaces } = body
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1) return null
  if (choices !== undefined && (!Array.isArray(choices) || !choices.every(Number.isInteger)))
    return null
  if (id !== undefined && typeof id !== "string") return null
  if (replaces !== undefined && typeof replaces !== "number") return null
  return {
    number,
    ...(id !== undefined ? { id } : {}),
    ...(replaces !== undefined ? { replaces } : {}),
    ...(typeof choice === "number" && Number.isInteger(choice) ? { choice } : {}),
    ...(choices !== undefined ? { choices: choices as number[] } : {}),
    ...(typeof text === "string" ? { text } : {}),
  }
}

async function handleHomeChange(
  ctx: Ctx,
  host: HomeHost,
  body: Record<string, unknown>,
  files: Incoming[],
) {
  const change = answerChangeOf(body)
  if (change === null)
    return err({ code: "bad_args", message: "expected { number, choice | choices | text }" })
  const changed = await withAnswerFiles(ctx, host, { files }, (saved) =>
    changeAnswer(ctx, host, change, saved),
  )
  return changed.ok ? ok({ answered: changed.data }) : changed
}

async function handleHomeAnswer(
  ctx: Ctx,
  host: HomeHost,
  body: Record<string, unknown>,
  files: Incoming[],
) {
  const answer = appAnswerOf(body)
  if (answer === null) {
    return err({
      code: "bad_args",
      message: "expected { id, choice | text | more: { request } | unsure: true }",
    })
  }
  return answerFromApp(ctx, host, answer, { files })
}

export async function postHomeQuestion(
  ctx: Ctx,
  projectId: string,
  action: "answer" | "cancel" | "change",
  body: Record<string, unknown>,
  files: Incoming[] = [],
) {
  const host = await homeHost(ctx, projectId)
  if (!host.ok) return host
  if (action === "cancel") {
    const cancelled = await cancelMore(ctx, host.data)
    return cancelled.ok ? ok({ question: cancelled.data }) : cancelled
  }
  if (action === "change") return handleHomeChange(ctx, host.data, body, files)
  return handleHomeAnswer(ctx, host.data, body, files)
}

export async function postQuestionCancel(ctx: Ctx, id: string) {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const cancelled = await cancelMore(ctx, found.data.task)
  return cancelled.ok ? ok({ question: cancelled.data }) : cancelled
}

export async function postQuestionChange(
  ctx: Ctx,
  id: string,
  body: Record<string, unknown>,
  files: Incoming[] = [],
) {
  const change = answerChangeOf(body)
  if (change === null)
    return err({ code: "bad_args", message: "expected { number, choice | choices | text }" })
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const changed = await withAnswerFiles(ctx, found.data.task, { files }, (saved) =>
    changeAnswer(ctx, found.data.task, change, saved),
  )
  return changed.ok ? ok({ answered: changed.data }) : changed
}
