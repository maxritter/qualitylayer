// `cancel`, `poll`, and `progress` subcommands for `qualitylayer question`.

import {
  TASK_GONE,
  taskGone,
  waitForRuntimeChange,
  waitSliceMs,
} from "../../core/run/watch-runtime.ts"
import { pickerPending, reconcilePickerCompletions } from "../../core/task/picker-completion.ts"
import {
  agentSession,
  answeredQuestions,
  cancelQuestion,
  moreProgress,
  openQuestion,
  takeMeanwhile,
  takeMoreRequest,
  waitingMore,
} from "../../core/task/question.ts"
import {
  cancelBatch,
  clarificationInstructions,
  pendingClarifications,
  pollBatch,
  readBatch,
} from "../../core/task/question-batch.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { thenDoOf } from "./question-batch.ts"
import { decidedGateForPoll, type Host, questionUsage } from "./question-shared.ts"
import { parseWaitSeconds } from "./wait-seconds.ts"

type Flags = Record<string, string | true>

export async function cancelQuestionCmd(
  ctx: Ctx,
  task: Host,
  flags: Flags,
): Promise<Result<unknown>> {
  const id = typeof flags.id === "string" ? flags.id : undefined
  const batch = typeof flags.batch === "string" ? flags.batch : undefined
  if (!id && !batch)
    return err({
      code: "bad_args",
      message: "usage: question cancel --id <question-id> | --batch <batch-id>",
    })
  if (batch || (id && (await readBatch(ctx, task))?.questions.some((q) => q.id === id))) {
    const cancelled = await cancelBatch(ctx, task, { batch, id })
    // What the person answered before comes along: nobody is called for it once the batch is closed.
    return cancelled.ok ? ok({ ...cancelled.data, ...(await takeMeanwhile(ctx, task)) }) : cancelled
  }
  return cancelQuestion(ctx, task, id as string)
}

function parsePollWait(flags: Flags): Result<{ wait: boolean; seconds?: number }> {
  const seconds = parseWaitSeconds(flags["wait-seconds"])
  if (!seconds.ok) return seconds
  return seconds.data === undefined
    ? ok({ wait: flags.wait === true })
    : ok({ wait: true, seconds: seconds.data })
}

/** The answers the person sent back for more words, of one batch when it is named. */
async function clarificationsOf(ctx: Ctx, task: Host, batch: string | undefined) {
  return (await pendingClarifications(ctx, task)).filter(
    (request) => batch === undefined || request.batch === batch,
  )
}

async function isPollReady(ctx: Ctx, task: Host, batch?: string): Promise<boolean> {
  if ((await clarificationsOf(ctx, task, batch)).length > 0) return true
  if (batch !== undefined) {
    const current = await readBatch(ctx, task, batch)
    return current === null || current.questions.length === 0
  }
  if ((await readBatch(ctx, task))?.questions.length) return false
  const history = await answeredQuestions(ctx, task)
  if (history.some((answer) => answer.delivered === false && !answer.reopened)) return true
  const open = await openQuestion(ctx, task)
  return open === null || waitingMore(open)
}

async function validatePollBatch(
  ctx: Ctx,
  task: Host,
  batch: string | undefined,
): Promise<Result<void>> {
  const polled = batch ? await readBatch(ctx, task, batch) : null
  if (batch && !polled) return err({ code: "bad_args", message: "unknown batch id" })
  if (batch && polled?.session && polled.session !== agentSession(ctx.env))
    return err({
      code: "bad_args",
      message: "Only the native session that asked this batch may poll its answers.",
    })
  return ok(undefined)
}

type PollReplyInput = {
  taken: Record<string, unknown>
  /** An answer from the App waits for what the agent did with it. */
  owed: boolean
  clarifications: Awaited<ReturnType<typeof pendingClarifications>>
  batch: string | undefined
  timedOut: boolean
  decided: Record<string, unknown> | null
  /** The questions the person has not answered yet. */
  open: string[]
}

function formatPollReply({
  taken,
  owed,
  clarifications,
  batch,
  timedOut,
  decided,
  open,
}: PollReplyInput): Record<string, unknown> {
  if (clarifications.length) {
    return {
      ...taken,
      more_requests: clarifications,
      then_do: clarificationInstructions(clarifications),
    }
  }
  if (timedOut) {
    const batchFlag = batch ? ` --batch ${batch}` : ""
    return {
      ...taken,
      waiting: true,
      then_do: `Still waiting. Run \`qualitylayer question poll${batchFlag} --wait --json\` again.`,
    }
  }
  if (decided !== null) return { ...taken, ...decided }
  if (Object.keys(taken).length === 0)
    return {
      then_do:
        open.length > 0
          ? "No new answer yet. The questions in `still_open` wait for the person."
          : "No answer waits for you. Go on.",
    }
  return {
    ...taken,
    then_do: owed
      ? 'Work each answer in, then say what you did with it: `qualitylayer question reply <id> --text "<what>"`.'
      : "Work the answers in and go on.",
  }
}

export async function pollQuestionCmd(
  ctx: Ctx,
  task: Host,
  flags: Flags,
): Promise<Result<unknown>> {
  const waitOpts = parsePollWait(flags)
  if (!waitOpts.ok) return waitOpts
  const batch = typeof flags.batch === "string" ? flags.batch : undefined
  const validated = await validatePollBatch(ctx, task, batch)
  if (!validated.ok) return validated
  const timedOut = waitOpts.data.wait
    ? (await waitForRuntimeChange(
        task.runtimeDir,
        async () =>
          (await isPollReady(ctx, task, batch)) || (await taskGone(ctx, task)) ? true : null,
        waitSliceMs(ctx, waitOpts.data.seconds),
      )) === null
    : false
  if (waitOpts.data.wait && (await taskGone(ctx, task))) return ok({ then_do: TASK_GONE })
  const completion = await reconcilePickerCompletions(ctx, task)
  const { news, answers, owed } = await pollBatch(ctx, task, batch)
  const heard = news.answered_meanwhile !== undefined
  const taken = {
    ...news,
    ...(heard || answers.length === 0 ? {} : { answers }),
    ...pickerPending(completion),
  }
  const open = (await readBatch(ctx, task, batch))?.questions.map((question) => question.id) ?? []
  const clarifications = await clarificationsOf(ctx, task, batch)
  const more = batch === undefined ? await takeMoreRequest(ctx, task) : null
  if (more?.status === "more")
    return ok({
      ...taken,
      ...more,
      then_do: thenDoOf(more, undefined, false, false),
    })
  const decided = heard ? null : await decidedGateForPoll(ctx, task)
  return ok({
    ...formatPollReply({ taken, owed, clarifications, batch, timedOut, decided, open }),
    ...(open.length > 0 ? { still_open: open } : {}),
  })
}

export async function progressQuestionCmd(
  ctx: Ctx,
  task: Host,
  raw: string,
): Promise<Result<unknown>> {
  if (raw === "") return err({ code: "bad_args", message: questionUsage() })
  return ok({ recorded: await moreProgress(ctx, task, raw) })
}
