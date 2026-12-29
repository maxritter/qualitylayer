// `qualitylayer question show` and `qualitylayer question more`.

import { resolve } from "node:path"
import { detectAgent } from "../../core/agents/detect.ts"
import { answerSingleMore, openQuestion, showQuestion } from "../../core/task/question.ts"
import { answerMore, readBatch, showBatch } from "../../core/task/question-batch.ts"
import { askedInAgent } from "../../core/task/sides.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { appWaitReply } from "./question-batch.ts"
import {
  asExitQuestion,
  chatAsk,
  type Host,
  NEVER,
  parsedQuestionJson,
  questionUrl,
  terminalQuestions,
} from "./question-shared.ts"

/** `question show <id>` for the open question that is no batch's: the stored card, null for another id. */
async function readOpenQuestion(
  ctx: Ctx,
  task: Host,
  id: string,
): Promise<Record<string, unknown> | null> {
  const batched = (await readBatch(ctx, task))?.questions.some((q) => q.id === id) === true
  const open = batched ? null : await openQuestion(ctx, task)
  if (open === null || open.id !== id) return null
  return {
    status: "open",
    id: open.id,
    number: open.number,
    question: open.question,
    choices: open.choices,
    recommended: open.recommended,
    recommended_choice: open.choices[open.recommended]?.label ?? null,
    ...(open.why !== undefined ? { why: open.why } : {}),
    since: new Date(open.asked).toISOString(),
  }
}

async function showById(ctx: Ctx, task: Host, id: string): Promise<Result<unknown>> {
  // The one open question by its id, as it is stored: what the person sees recommended, and why.
  const open = await readOpenQuestion(ctx, task, id)
  if (open !== null) return ok(open)
  const shown = await showBatch(ctx, task, id)
  return shown.ok
    ? ok({
        ...shown.data,
        then_do:
          "`batch` is what `question ask --batch` takes: change what you need and send it again; the answers in `answers` are kept. To answer one Tell me more request, use `question more <id> --file <json>` instead.",
      })
    : shown
}

export async function showQuestionCmd(ctx: Ctx, task: Host, raw: string): Promise<Result<unknown>> {
  if (/^[A-Za-z0-9_-]{1,120}$/.test(raw)) return showById(ctx, task, raw)
  const input = parsedQuestionJson(raw)
  if (!input.ok) return input
  const replaced = await openQuestion(ctx, task)
  const shown = await showQuestion(ctx, task, await asExitQuestion(ctx, task, input.data), {
    agent: detectAgent(ctx.env),
  })
  if (!shown.ok) return shown
  const note = replaced
    ? {
        replaced: `This replaced the open question ${replaced.id}, which is no longer shown; its answer, if any, was not recorded.`,
      }
    : {}
  if (askedInAgent(task, [shown.data])) {
    const open = await openQuestion(ctx, task)
    const mine = open ? [open] : []
    return ok({
      ...shown.data,
      ...note,
      ...(await terminalQuestions(ctx, mine, chatAsk(task, mine))),
    })
  }
  const app = await questionUrl(ctx, task)
  const waits = appWaitReply(ctx, task)
  return ok({
    ...shown.data,
    ...note,
    ...(waits.wait ? { wait: waits.wait } : {}),
    ...(app !== undefined ? { app, cockpit: app } : {}),
    instructions:
      `${waits.then_do} ` +
      "qualitylayer question ask with the same JSON remains available and returns the question's answer.",
  })
}

async function readMorePatch(
  ctx: Ctx,
  raw: string,
  fileFlag: string | true | undefined,
): Promise<Result<unknown>> {
  if (raw === "" || typeof fileFlag !== "string")
    return err({
      code: "bad_args",
      message:
        'usage: qualitylayer question more <question-id> --file <json: {"found": {"text", "evidence"}, "question"?, "choices"?: [{"label"?, "facts"?, "evidence"?, "diagram"?}], "grade"?, "why"?}>',
    })
  try {
    return ok(JSON.parse(await ctx.fs.readFile(resolve(ctx.env.cwd(), fileFlag))))
  } catch {
    return err({
      code: "bad_args",
      message: `${fileFlag} could not be read as JSON; give the path of the file you wrote`,
    })
  }
}

export async function moreQuestionCmd(
  ctx: Ctx,
  task: Host,
  raw: string,
  fileFlag: string | true | undefined,
): Promise<Result<unknown>> {
  const patch = await readMorePatch(ctx, raw, fileFlag)
  if (!patch.ok) return patch
  const single = await openQuestion(ctx, task)
  const isSingleChat =
    askedInAgent(task, single ? [single] : []) &&
    !(await readBatch(ctx, task))?.questions.some((q) => q.id === raw)
  if (isSingleChat) {
    const answered = await answerSingleMore(ctx, task, raw, patch.data)
    return answered.ok
      ? ok({
          ...answered.data,
          ...(await terminalQuestions(
            ctx,
            [answered.data.question],
            chatAsk(task, [answered.data.question]),
          )),
        })
      : answered
  }
  const answered = await answerMore(ctx, task, raw, patch.data)
  if (!answered.ok) return answered
  if (askedInAgent(task, [answered.data.question]))
    return ok({
      ...answered.data,
      ...(await terminalQuestions(
        ctx,
        [answered.data.question],
        chatAsk(task, [answered.data.question]),
      )),
    })
  return ok({
    ...answered.data,
    then_do: `The request is answered and the App shows the new wording.${answered.data.ignored ? ` Passed over, the stored question keeps them: ${answered.data.ignored.join(", ")}.` : ""} Poll for the rest of the batch with qualitylayer question poll --batch ${answered.data.batch}.`,
    never: NEVER,
  })
}
