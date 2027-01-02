// The person's words kept as an answer, also to a question another chat asked, passed on by the agent
// the person told it.

import { agentSession, sessionIdentity } from "../../core/agents/detect.ts"
import { aboutTask } from "../../core/run/asked-about.ts"
import { enqueuePendingWake } from "../../core/run/pending-wake.ts"
import { personAsked } from "../../core/run/person-asked.ts"
import { sessionCaller } from "../../core/run/session-caller.ts"
import { openQuestion, type Question } from "../../core/task/question.ts"
import { answerFromApp } from "../../core/task/question-app.ts"
import { answerBatch, pickedBatchAnswer, readBatch } from "../../core/task/question-batch.ts"
import type { Task } from "../../core/task/store.ts"
import { requiresChoice, typedAnswer, typedChoiceRefusal } from "../../core/task/typed-choice.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { Host } from "./question-shared.ts"

export type LoadedBatch = Awaited<ReturnType<typeof readBatch>>

/** The sessions this command may speak for, by the names a question keeps them under. */
export const ownSessions = (ctx: Ctx) => [agentSession(ctx.env), sessionIdentity(ctx.env)?.id]

/** The person's words as the answer: one of the choices where they name it, else their own text. */
export async function keepTyped(
  ctx: Ctx,
  task: Host,
  open: Question,
  { batch, raw }: { batch: LoadedBatch; raw: string },
): Promise<Result<unknown>> {
  const member = batch?.questions.some((q) => q.id === open.id) ? batch : null
  // A review, hold or prerequisite question settles something only through one of its choices.
  const typed = typedAnswer(raw, open.choices)
  if (
    typed.kind !== "choice" &&
    requiresChoice(open) &&
    !/^(?:(?:tell me )?more|not sure|unsure)$/i.test(raw.trim())
  )
    return err({
      code: "bad_args",
      message: typedChoiceRefusal(raw, open.choices, typed, open.gate),
    })
  let answer = pickedBatchAnswer(
    open,
    batch?.id ?? "",
    { question: open.question, answer: raw },
    "typed",
  )
  // A number, "the first one" or "Confirmed" with words beside it is that choice; the words are its note.
  const own = typedAnswer(raw, open.choices, {
    recommended: open.recommended,
    own: !requiresChoice(open),
  })
  const note = "text" in answer && own.kind === "choice" ? own.note : undefined
  if (note !== undefined && own.kind === "choice")
    answer = { batch: batch?.id ?? "", id: open.id, choice: own.index }
  const { batch: _batch, ...singleAnswer } = answer
  const options = { via: "chat" as const, expected: open, ...(note !== undefined ? { note } : {}) }
  const saved = member
    ? await answerBatch(ctx, task, answer, options)
    : await answerFromApp(ctx, task, singleAnswer, options)
  return saved.ok ? ok({ ...saved.data, recorded: true }) : saved
}

type Asked = { id: string | undefined; batch: LoadedBatch }

/** The open question when another chat asked it; null for one of this chat's own, and for an approval. */
async function askedElsewhere(
  ctx: Ctx,
  task: Host,
  { id, batch }: Asked,
): Promise<Question | null> {
  const caller = sessionCaller(ctx)
  if (!caller.ok || caller.data === null) return null
  const open = batch?.questions.find((q) => q.id === id) ?? (await openQuestion(ctx, task))
  if (!open?.session || (id && open.id !== id) || ownSessions(ctx).includes(open.session))
    return null
  return open.gate !== undefined || requiresChoice(open) ? null : open
}

/**
 * The answer to a question another chat asked: the person's words must say that they mean this task, as an
 * approval from the Inbox does. An approval is never answered so. Null for every other question, which goes
 * its usual way.
 */
export async function answeredElsewhere(
  ctx: Ctx,
  task: Host,
  { raw, choice, ...asked }: { raw: string; choice: number | undefined } & Asked,
): Promise<Result<unknown> | null> {
  const open = "slug" in task ? await askedElsewhere(ctx, task, asked) : null
  if (!open || !("slug" in task)) return null
  const allowed = await personAsked(ctx, {
    ...{ quote: raw, what: "answers a question of another task", passedOn: true },
    ...{ about: aboutTask(ctx, task), since: open.asked },
  })
  if (!allowed.ok) return allowed
  const { batch } = asked
  const saved = await saveElsewhere(ctx, task, open, { batch, raw, choice })
  // The chat that asked is called for all its answers once the last one is given here.
  if (saved.ok && batch && !(await readBatch(ctx, task, batch.id))?.questions.length)
    await enqueuePendingWake(ctx, task, {
      kind: "answers-ready",
      batchId: batch.id,
      questionIds: [open.id],
    })
  return saved
}

async function saveElsewhere(
  ctx: Ctx,
  task: Task,
  open: Question,
  { batch, raw, choice }: { batch: LoadedBatch; raw: string; choice: number | undefined },
): Promise<Result<unknown>> {
  if (choice === undefined) return keepTyped(ctx, task, open, { batch, raw })
  if (open.choices[choice - 1] === undefined)
    return err({ code: "bad_args", message: `--choice takes 1 to ${open.choices.length}.` })
  const answer = { id: open.id, choice: choice - 1 }
  const options = { via: "chat" as const, expected: open, note: raw }
  const saved = batch?.questions.includes(open)
    ? await answerBatch(ctx, task, { ...answer, batch: batch.id }, options)
    : await answerFromApp(ctx, task, answer, options)
  return saved.ok ? ok({ ...saved.data, recorded: true }) : saved
}
