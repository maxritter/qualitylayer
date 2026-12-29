// `qualitylayer question ask` (single and batch) for `qualitylayer question`.

import { join } from "node:path"
import { detectAgent } from "../../core/agents/detect.ts"
import { readVerifyExit } from "../../core/next/verify-exit.ts"
import { projectRuntimeDir } from "../../core/paths.ts"
import { FRONT_DUE } from "../../core/task/prompts.ts"
import {
  type AskReply,
  askQuestion,
  longFactsWarning,
  markFront,
  markStopped,
  type Question,
  replyOf,
  takeMeanwhile,
  waitForAnswer,
} from "../../core/task/question.ts"
import { askedInAgent } from "../../core/task/sides.ts"
import { appendEvent } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { needsYou } from "../browser.ts"
import { appWaitReply, thenDoOf } from "./question-batch.ts"
import {
  asExitQuestion,
  askWaits,
  BUILD_ALREADY_ASKED,
  BUILD_ASKED,
  chatAsk,
  type Host,
  msOf,
  parsedQuestionJson,
  questionUrl,
  terminalQuestions,
} from "./question-shared.ts"

async function askInChat(
  ctx: Ctx,
  task: Host,
  asked: Extract<Awaited<ReturnType<typeof askQuestion>>, { ok: true }>["data"],
): Promise<Result<unknown>> {
  const { question } = asked
  if (asked.answered)
    return ok({
      ...replyOf(asked.answered, question.choices),
      ...(await takeMeanwhile(ctx, task)),
    })
  if (asked.decided !== undefined && question.gate)
    return ok({ status: "decided", id: question.id, gate: question.gate, decision: asked.decided })
  if (asked.fresh)
    await appendEvent(ctx, task, {
      event: "question_asked",
      id: question.id,
      number: question.number,
      front: false,
      ...(question.gate !== undefined ? { gate: question.gate } : {}),
      ...(question.item !== undefined ? { item: question.item } : {}),
    })
  const how = chatAsk(task, [question], !asked.fresh && !asked.replaced)
  return ok({
    status: "asked_in_chat",
    id: question.id,
    number: question.number,
    question: question.question,
    ...(await terminalQuestions(ctx, [question], how)),
  })
}

async function announceAppQuestion(
  ctx: Ctx,
  task: Host,
  question: Question,
  fresh: boolean,
  app: string | undefined,
): Promise<void> {
  const due = join(projectRuntimeDir(ctx, task.repoId), FRONT_DUE)
  // Verify's exit comes when nothing goes on without the person: it is brought to them like the first.
  const leads = question.number === 1 || (await readVerifyExit(ctx, task))?.id === question.id
  const first = (await ctx.fs.exists(due)) || (fresh && leads && question.front !== true)
  if (first) {
    await ctx.fs.remove(due).catch(() => {})
    const shown = app && {
      title: `Question ${question.number} for you`,
      body: question.question,
    }
    // A page that is open already tells the person itself, unless the question says that was done.
    if (!shown || (await needsYou(ctx, app, shown)) !== "page-open")
      await markFront(ctx, task, question.id)
  }
  if (fresh)
    await appendEvent(ctx, task, {
      event: "question_asked",
      id: question.id,
      number: question.number,
      front: first,
      ...(question.gate !== undefined ? { gate: question.gate } : {}),
      ...(question.item !== undefined ? { item: question.item } : {}),
    })
}

async function waitForAppAnswer(
  ctx: Ctx,
  task: Host,
  question: Question,
  seconds: number | undefined,
): Promise<AskReply> {
  // Esc, Ctrl-C or a killed shell: the card says it stopped waiting, and an answer is kept.
  const stop = (code: number) => () => {
    void markStopped(ctx, task, question.id).finally(() => process.exit(code))
  }
  const onInt = stop(130)
  const onTerm = stop(143)
  process.once("SIGINT", onInt)
  process.once("SIGTERM", onTerm)
  try {
    return await waitForAnswer(ctx, task, question, {
      sliceMs:
        seconds !== undefined ? seconds * 1000 : msOf(ctx, "QUALITYLAYER_ASK_SLICE_MS", undefined),
      beatMs: msOf(ctx, "QUALITYLAYER_ASK_BEAT_MS", undefined),
    })
  } finally {
    process.off("SIGINT", onInt)
    process.off("SIGTERM", onTerm)
  }
}

async function formatAppReply(
  ctx: Ctx,
  task: Host,
  question: Question,
  reply: AskReply,
  app: string | undefined,
): Promise<Result<unknown>> {
  const approval = question.gate !== undefined && question.item === undefined
  const next =
    reply.status !== "waiting"
      ? {
          ...(reply.status === "more" ? { wait: "qualitylayer question poll" } : {}),
          then_do: thenDoOf(reply, question.gate, approval, task.stage === "shipped"),
        }
      : askWaits(task)
        ? appWaitReply(ctx, task)
        : { then_do: BUILD_ASKED }
  return ok({
    ...reply,
    ...(await takeMeanwhile(ctx, task)),
    ...(app !== undefined ? { app, cockpit: app } : {}),
    ...next,
  })
}

async function askInApp(
  ctx: Ctx,
  task: Host,
  asked: Extract<Awaited<ReturnType<typeof askQuestion>>, { ok: true }>["data"],
  seconds: number | undefined,
): Promise<Result<unknown>> {
  const { question } = asked
  const app = await questionUrl(ctx, task)
  if (asked.answered !== null)
    return formatAppReply(ctx, task, question, replyOf(asked.answered, question.choices), app)
  if (asked.decided !== undefined && question.gate !== undefined)
    return formatAppReply(
      ctx,
      task,
      question,
      { status: "decided", id: question.id, gate: question.gate, decision: asked.decided },
      app,
    )
  await announceAppQuestion(ctx, task, question, asked.fresh, app)
  // The build goes on: the card is recorded, and an explicit --wait-seconds is the agent's own wait.
  if (!askWaits(task) && seconds === undefined) {
    const already = !asked.fresh && !asked.replaced
    return ok({
      status: "asked",
      id: question.id,
      number: question.number,
      ...(already ? { already: true, since: new Date(question.asked).toISOString() } : {}),
      ...(await takeMeanwhile(ctx, task)),
      ...(app !== undefined ? { app, cockpit: app } : {}),
      then_do: already ? BUILD_ALREADY_ASKED : BUILD_ASKED,
    })
  }
  return formatAppReply(
    ctx,
    task,
    question,
    await waitForAppAnswer(ctx, task, question, seconds),
    app,
  )
}

export async function askSingleJson(
  ctx: Ctx,
  task: Host,
  raw: string,
  flags: Record<string, string | true>,
): Promise<Result<unknown>> {
  const input = parsedQuestionJson(raw)
  return input.ok ? askSingleCmd(ctx, task, input.data, flags) : input
}

/** Ask one question, given as the JSON form's fields. */
export async function askSingleCmd(
  ctx: Ctx,
  task: Host,
  input: unknown,
  flags: Record<string, string | true>,
): Promise<Result<unknown>> {
  if (flags["wait-seconds"] !== undefined && typeof flags["wait-seconds"] !== "string")
    return err({ code: "bad_args", message: "--wait-seconds needs an integer from 1 to 510" })
  const seconds = flags["wait-seconds"] === undefined ? undefined : Number(flags["wait-seconds"])
  if (seconds !== undefined && (!Number.isInteger(seconds) || seconds < 1 || seconds > 510))
    return err({ code: "bad_args", message: "--wait-seconds must be an integer from 1 to 510" })
  const asked = await askQuestion(ctx, task, await asExitQuestion(ctx, task, input), {
    agent: detectAgent(ctx.env),
  })
  if (!asked.ok) return asked
  const replied = askedInAgent(task, [asked.data.question])
    ? await askInChat(ctx, task, asked.data)
    : await askInApp(ctx, task, asked.data, seconds)
  // A fact over its limit was trimmed rather than refused: the reply says so once.
  const warning = longFactsWarning(input)
  return warning !== null && replied.ok && typeof replied.data === "object"
    ? ok({ ...replied.data, warnings: [warning] })
    : replied
}
