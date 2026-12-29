// question ask "<question>" "<choice>" … | '<json>' · question show '<json>' · question link <id> --points 1,3 · question more <id> --file <json> · question show <batch-id> · question progress "<line>" · question answered
// "<choice>": thin CLI dispatcher over sibling question modules.

import { unreadQuestion } from "../../core/factory-runtime/background.ts"
import { type Ctx, err, type Result } from "../../ctx.ts"
import { answeredQuestionCmd } from "./question-answered.ts"
import { askSingleCmd, askSingleJson } from "./question-ask.ts"
import { askBatchCmd, askBatchJson } from "./question-batch.ts"
import { cancelQuestionCmd, pollQuestionCmd, progressQuestionCmd } from "./question-manage.ts"
import { markNextQuestion, plainQuestions } from "./question-plain.ts"
import { linkQuestionCmd, replyQuestionCmd } from "./question-reply.ts"
import { type Host, hostOf, questionUsage, reviewOf } from "./question-shared.ts"
import { moreQuestionCmd, showQuestionCmd } from "./question-show.ts"
import { parseArgs, requireTask } from "./shared.ts"

const QUESTION_SUBS = new Set([
  "show",
  "answered",
  "ask",
  "progress",
  "poll",
  "cancel",
  "link",
  "more",
  "reply",
])

type Flags = Record<string, string | true>

function dispatchQuestionSub(
  ctx: Ctx,
  sub: string,
  task: Host,
  raw: string,
  flags: Flags,
): Promise<Result<unknown>> {
  const handlers: Record<string, () => Promise<Result<unknown>>> = {
    cancel: () => cancelQuestionCmd(ctx, task, flags),
    poll: () => pollQuestionCmd(ctx, task, flags),
    reply: () => replyQuestionCmd(ctx, task, raw, flags),
    more: () => moreQuestionCmd(ctx, task, raw, flags.file),
    link: () => linkQuestionCmd(ctx, task, raw, flags.points),
    ask: () =>
      flags.batch !== undefined || flags["batch-file"] !== undefined || flags.file !== undefined
        ? askBatchJson(ctx, task, typeof flags.batch === "string" ? flags.batch : raw, flags)
        : askSingleJson(ctx, task, raw, flags),
    show: () => showQuestionCmd(ctx, task, raw),
    progress: () => progressQuestionCmd(ctx, task, raw),
    answered: () =>
      answeredQuestionCmd(ctx, task, raw, typeof flags.id === "string" ? flags.id : undefined),
  }
  return (handlers[sub] as () => Promise<Result<unknown>>)()
}

export const questionCmd = async (ctx: Ctx, args: string[]): Promise<Result<unknown>> =>
  (args[0] === "ask" ? await unreadQuestion(ctx, requireTask) : null) ?? runQuestionCmd(ctx, args)

async function runQuestionCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub, ...rest] = args
  if (!sub || !QUESTION_SUBS.has(sub)) return err({ code: "bad_args", message: questionUsage() })
  const normalized =
    sub === "ask"
      ? rest.flatMap((arg) => (arg.startsWith("--batch=") ? ["--batch", arg.slice(8)] : [arg]))
      : rest
  const { positional, flags } = parseArgs(markNextQuestion(normalized), [
    "wait-seconds",
    "batch-file",
    "text",
    "answer-at",
    "id",
    "points",
    "file",
    ...(sub === "poll" || sub === "cancel" ? ["batch"] : []),
  ])
  if (flags.id !== undefined && typeof flags.id !== "string")
    return err({ code: "bad_args", message: "--id needs the exact question id" })
  if (flags.home === true && (sub === "ask" || sub === "show"))
    return err({
      code: "bad_args",
      message:
        "new intake questions belong to a task's Plan; start the task, then ask there. Legacy Home questions remain available through poll, answered and cancel.",
    })
  const plain = sub === "ask" ? plainQuestions(positional) : null
  if (plain !== null) {
    const host = await hostOf(ctx, false)
    if (!host.ok) return host
    return "single" in plain
      ? askSingleCmd(ctx, host.data, plain.single, flags)
      : askBatchCmd(ctx, host.data, plain.batch)
  }
  const raw = positional.join(" ").trim()
  const isBatchFlag =
    flags.batch !== undefined || flags["batch-file"] !== undefined || flags.file !== undefined
  const single = (sub === "ask" || sub === "show") && !isBatchFlag
  const task = await hostOf(ctx, flags.home === true, single ? reviewOf(raw) : undefined)
  if (!task.ok) return task
  return dispatchQuestionSub(ctx, sub, task.data, raw, flags)
}
