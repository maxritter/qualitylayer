// `cancel`, `poll`, and `progress` subcommands for `qualitylayer question`.

import { withFollowUpCommand } from "../../core/follow-up.ts"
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
import { askedInAgent } from "../../core/task/sides.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { thenOf } from "./question-batch.ts"
import {
  decidedGateForPoll,
  type Host,
  NEVER,
  questionUsage,
  TERMINAL_NEVER,
} from "./question-shared.ts"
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
      message: "usage: question cancel --id <question-id> | --batch <batch-id> [--home]",
    })
  if (batch || (id && (await readBatch(ctx, task))?.questions.some((q) => q.id === id)))
    return cancelBatch(ctx, task, { batch, id })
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
): Promise<Result<string>> {
  const polled = batch ? await readBatch(ctx, task, batch) : await readBatch(ctx, task)
  const never = askedInAgent(task, polled?.questions ?? []) ? TERMINAL_NEVER : NEVER
  if (batch && !polled) return err({ code: "bad_args", message: "unknown batch id" })
  if (batch && polled?.session && polled.session !== agentSession(ctx.env))
    return err({
      code: "bad_args",
      message: "Only the native session that asked this batch may poll its answers.",
    })
  return ok(never)
}

type PollReplyInput = {
  taken: Record<string, unknown>
  clarifications: Awaited<ReturnType<typeof pendingClarifications>>
  batch: string | undefined
  timedOut: boolean
  never: string
  decidedGate: { target: string; decision: string } | null
}

function formatPollReply({
  taken,
  clarifications,
  batch,
  timedOut,
  never,
  decidedGate,
}: PollReplyInput): Record<string, unknown> {
  if (clarifications.length) {
    return {
      ...taken,
      more_requests: clarifications,
      then: clarificationInstructions(clarifications),
      never,
    }
  }
  if (timedOut) {
    const batchFlag = batch ? ` --batch ${batch}` : ""
    // Read again and again while the person thinks: only what is new, and the one command.
    const news = Object.fromEntries(
      Object.entries(taken).filter(
        ([key, value]) =>
          key !== "links" && key !== "receipts" && !(Array.isArray(value) && value.length === 0),
      ),
    )
    return withFollowUpCommand(
      { ...news, waiting: true },
      `Still waiting. Run \`qualitylayer question poll${batchFlag} --wait --json\` again.`,
    )
  }
  if (decidedGate !== null) {
    const reply = withFollowUpCommand(
      { ...taken, gate: decidedGate },
      "The gate decision is recorded. Run `qualitylayer next` to continue.",
    )
    return { ...reply, never }
  }
  return {
    ...taken,
    then: "Fold each answer into its linked Done means points before dependent work. Record what you did with `qualitylayer question reply <id> --text <reply>`. Keep working on independent tasks.",
    never,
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
  if (waitOpts.data.wait && (await taskGone(ctx, task)))
    return ok(withFollowUpCommand({}, TASK_GONE))
  const completion = await reconcilePickerCompletions(ctx, task)
  const taken = { ...(await pollBatch(ctx, task, batch)), ...pickerPending(completion) }
  const clarifications = await clarificationsOf(ctx, task, batch)
  const more = batch === undefined ? await takeMoreRequest(ctx, task) : null
  if (more?.status === "more")
    return ok({
      ...withFollowUpCommand({ ...taken, ...more }, thenOf(more, undefined, false, false)),
      never: NEVER,
    })
  const decidedGate = await decidedGateForPoll(ctx, task, taken)
  return ok(
    formatPollReply({ taken, clarifications, batch, timedOut, never: validated.data, decidedGate }),
  )
}

export async function progressQuestionCmd(
  ctx: Ctx,
  task: Host,
  raw: string,
): Promise<Result<unknown>> {
  if (raw === "") return err({ code: "bad_args", message: questionUsage() })
  return ok({ recorded: await moreProgress(ctx, task, raw) })
}
