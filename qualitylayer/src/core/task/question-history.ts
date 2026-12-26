import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { Attachment } from "../interaction-docs/attachments.ts"
import { dropAnswerWakes } from "../run/pending-wake.ts"
import { holdingBatch, planBatchClosed, readStoredBatches } from "./question-batch-store.ts"
import { computeNextAnswer, type NextAnswer } from "./question-next-answer.ts"
import { answeredQuestions, withQuestionLock, writeAnswered } from "./question-store.ts"
import {
  type AnswerChange,
  type AnsweredQuestion,
  answerFilesOf,
  type Meanwhile,
  type Runtime,
  replyOf,
} from "./question-types.ts"

type Batch = ReturnType<typeof holdingBatch>

/** The answer `input` names, while it is the current one and nothing approved holds it. */
async function changeableAnswer(
  ctx: Ctx,
  task: Runtime,
  input: AnswerChange,
  all: AnsweredQuestion[],
): Promise<Result<{ entry: AnsweredQuestion; batch: Batch }>> {
  const matching = all.filter(
    (a) => a.number === input.number && (input.id === undefined || a.id === input.id),
  )
  const entry = matching.at(-1)
  if (entry === undefined)
    return err({ code: "bad_args", message: `question ${input.number} has no answer to change` })
  const replaced = input.replaces !== undefined && input.replaces !== lastAnsweredAt(entry)
  if (entry.reopened || replaced || matching.some((a) => a.id !== entry.id))
    return err({ code: "bad_args", message: "Read the current answer before changing it." })
  const batch = entry.id ? holdingBatch(await readStoredBatches(ctx, task), entry.id) : undefined
  if (batch && (await planBatchClosed(ctx, task, batch)))
    return err({ code: "bad_args", message: "This answer is part of the approved Plan now." })
  if (entry.gate !== undefined)
    return err({
      code: "bad_args",
      message: "a review question is changed on its item, not here",
    })
  return ok({ entry, batch })
}

const lastAnsweredAt = (entry: AnsweredQuestion): number => entry.changed?.at ?? entry.at

function saysTheSame(entry: AnsweredQuestion, next: NextAnswer, files: Attachment[]): boolean {
  return (
    next.choice === entry.choice &&
    JSON.stringify(next.picked) === JSON.stringify(entry.picked) &&
    next.note === entry.note &&
    files.length + (entry.files?.length ?? 0) === 0
  )
}

/** The record with its new answer; one the agent has not heard yet shows no change. */
function withNextAnswer(
  entry: AnsweredQuestion,
  next: NextAnswer,
  { files, batch, now }: { files: Attachment[]; batch: Batch; now: number },
): AnsweredQuestion {
  const {
    kind: _kind,
    words: _words,
    picked: _picked,
    pickedLabels: _pickedLabels,
    note: _note,
    files: _files,
    ...rest
  } = entry
  const at = Math.max(now, lastAnsweredAt(entry) + 1)
  const changed: AnsweredQuestion = {
    ...rest,
    ...(batch ? { at } : {}),
    ...next,
    ...(files.length > 0 ? { files } : {}),
    changed: { at, was: entry.changed?.was ?? entry.choice, delivered: false },
  }
  return entry.delivered === false ? (({ changed: _c, ...plain }) => plain)(changed) : changed
}

/** Change on a receipt: the person corrects an answer they gave; `files` are all it carries now. */
export async function changeAnswer(
  ctx: Ctx,
  task: Runtime,
  input: AnswerChange,
  files: Attachment[] = [],
): Promise<Result<AnsweredQuestion>> {
  return withQuestionLock(ctx, task, async () => {
    const all = await answeredQuestions(ctx, task)
    const found = await changeableAnswer(ctx, task, input, all)
    if (!found.ok) return found
    const { entry, batch } = found.data
    const computed = computeNextAnswer(entry, input)
    if (!computed.ok) return computed
    const next = computed.data
    if (saysTheSame(entry, next, files)) return ok(entry)
    const final = withNextAnswer(entry, next, { files, batch, now: ctx.clock.now() })
    await writeAnswered(
      ctx,
      task,
      all.map((a) => (a === entry ? final : a)),
    )
    return ok(final)
  })
}

function markDelivered(a: AnsweredQuestion, selected: boolean, now: number): AnsweredQuestion {
  if (!selected) return a
  return {
    ...a,
    ...(a.delivered === false ? { delivered: true, pickedAt: now } : {}),
    ...(a.changed !== undefined ? { changed: { ...a.changed, delivered: true } } : {}),
  }
}

/** Hand the agent what it has not heard yet, once. */
export async function takeMeanwhile(
  ctx: Ctx,
  task: Runtime,
  members?: ReadonlySet<string>,
): Promise<Meanwhile> {
  return withQuestionLock(ctx, task, async () => {
    const all = await answeredQuestions(ctx, task)
    const selected = (answer: AnsweredQuestion) =>
      members === undefined || (answer.id !== undefined && members.has(answer.id))
    const fresh = all.filter((a) => selected(a) && a.delivered === false && !a.reopened)
    const changed = all.filter(
      (a) => selected(a) && a.changed !== undefined && a.changed.delivered === false,
    )
    if (fresh.length === 0 && changed.length === 0) return {}
    await dropAnswerWakes(
      ctx,
      task,
      fresh.map((answer) => answer.id),
    )
    const now = ctx.clock.now()
    await writeAnswered(
      ctx,
      task,
      all.map((a) => markDelivered(a, selected(a), now)),
    )
    return {
      ...(fresh.length > 0 ? { answered_meanwhile: fresh.map((a) => replyOf(a)) } : {}),
      ...(changed.length > 0
        ? {
            changed_answers: changed.map((a) => ({
              ...(a.reopened ? { id: a.id } : {}),
              number: a.number,
              question: a.question,
              was: a.changed?.was ?? "",
              now: a.choice,
              ...answerFilesOf(a),
            })),
          }
        : {}),
    }
  })
}

export { reopenAnswer } from "./question-store.ts"
