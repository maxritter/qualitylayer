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

const isBatch = (flags: Flags): boolean =>
  [flags.batch, flags["batch-file"], flags.file].some((flag) => flag !== undefined)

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
      isBatch(flags)
        ? askBatchJson(ctx, task, typeof flags.batch === "string" ? flags.batch : raw, flags)
        : askSingleJson(ctx, task, raw, flags),
    show: () => showQuestionCmd(ctx, task, raw),
    progress: () => progressQuestionCmd(ctx, task, raw),
    answered: () =>
      answeredQuestionCmd(
        ctx,
        task,
        raw,
        typeof flags.id === "string" ? flags.id : undefined,
        flags.choice === undefined ? undefined : Number(flags.choice),
      ),
  }
  return (handlers[sub] as () => Promise<Result<unknown>>)()
}

export const questionCmd = async (ctx: Ctx, args: string[]): Promise<Result<unknown>> =>
  (args[0] === "ask" ? await unreadQuestion(ctx, requireTask) : null) ?? runQuestionCmd(ctx, args)

type Asked = { positional: string[]; flags: Flags }

function readArgs(sub: string, rest: string[]): Asked {
  const args =
    sub === "ask"
      ? rest.flatMap((arg) => (arg.startsWith("--batch=") ? ["--batch", arg.slice(8)] : [arg]))
      : rest
  return parseArgs(markNextQuestion(args), [
    "wait-seconds",
    "batch-file",
    "text",
    "answer-at",
    "id",
    "points",
    "choice",
    "file",
    ...(sub === "poll" || sub === "cancel" ? ["batch"] : []),
  ])
}

const asks = (sub: string): boolean => sub === "ask" || sub === "show"

/** What is wrong with the command as typed; null when it can run. */
function misused(sub: string | undefined, flags: Flags): string | null {
  if (!sub || !QUESTION_SUBS.has(sub)) return questionUsage()
  if (flags.id !== undefined && typeof flags.id !== "string")
    return "--id needs the exact question id"
  return flags.home === true && asks(sub)
    ? "new intake questions belong to a task's Plan; start the task, then ask there. Legacy Home questions remain available through poll, answered and cancel."
    : null
}

/** `question ask` in plain words: one question, or several after `--and`. */
async function askPlain(
  ctx: Ctx,
  plain: NonNullable<ReturnType<typeof plainQuestions>>,
  flags: Flags,
): Promise<Result<unknown>> {
  const host = await hostOf(ctx, false)
  if (!host.ok) return host
  return "single" in plain
    ? askSingleCmd(ctx, host.data, plain.single, flags)
    : askBatchCmd(ctx, host.data, plain.batch)
}

async function runQuestionCmd(ctx: Ctx, [sub = "", ...rest]: string[]): Promise<Result<unknown>> {
  const { positional, flags } = readArgs(sub, rest)
  const wrong = misused(sub, flags)
  if (wrong !== null) return err({ code: "bad_args", message: wrong })
  const plain = sub === "ask" ? plainQuestions(positional) : null
  if (plain !== null) return askPlain(ctx, plain, flags)
  const raw = positional.join(" ").trim()
  const single = asks(sub) && !isBatch(flags)
  const task = await hostOf(ctx, flags.home === true, single ? reviewOf(raw) : undefined)
  return task.ok ? dispatchQuestionSub(ctx, sub, task.data, raw, flags) : task
}
