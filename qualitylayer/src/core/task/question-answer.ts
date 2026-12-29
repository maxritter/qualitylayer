import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { doneMeansOf } from "../docs/done-means.ts"
import { folderDoc } from "../docs/names.ts"
import { addAnswers, putItemAnswer } from "../gate/comments.ts"
import type { Item } from "../items.ts"
import { applyPlacePick, PLACE_QUESTION_ID } from "./place.ts"
import { buildAnsweredEntry, resolveAnswerPick } from "./question-answer-build.ts"
import {
  answeredQuestions,
  openPath,
  openQuestion,
  withQuestionLock,
  writeAnswered,
} from "./question-store.ts"
import type {
  AnsweredQuestion,
  AnswerOptions,
  Question,
  QuestionChoice,
  Runtime,
} from "./question-types.ts"
import { appendEvent, type Task } from "./store.ts"

async function recordSettledItems(
  ctx: Ctx,
  task: Runtime & Partial<Pick<Task, "dir">>,
  open: Question,
  picked: QuestionChoice | undefined,
  choice: string,
): Promise<void> {
  if (!open.settles?.length) return
  await addAnswers(
    ctx,
    task,
    open.settles.map((item) => ({
      doc: folderDoc("plan"),
      item,
      kind: picked?.kind ?? "reply",
      remark: choice,
    })),
  )
  if (picked?.kind !== "agree" || !open.settles.includes("plan:done:1") || !task.dir) return
  for (const point of await doneMeansOf(ctx, { dir: task.dir })) {
    const item: Item = {
      id: `plan:done:1:${point.n}`,
      step: "plan",
      kind: "done",
      family: "decide",
      kindLabel: "What it must do",
      what: point.outcome,
      ...(point.how ? { why: point.how } : {}),
      state: "open",
      blocking: true,
      answers: { options: ["agree", "change"] },
    }
    await putItemAnswer(ctx, task, item, { kind: "agree", at: ctx.clock.now() })
  }
}

/**
 * The history with `entry` in the place of the answer it changes. An answer the agent already has is
 * told as a change (what it was, what it is now).
 */
function replacedAnswer(
  history: AnsweredQuestion[],
  old: AnsweredQuestion,
  entry: AnsweredQuestion,
): AnsweredQuestion[] {
  const { changed, ...withdrawn } = old
  const was = old.delivered === false ? changed?.was : old.choice
  return [
    ...history.map((a) => (a === old ? { ...withdrawn, reopened: true } : a)),
    was === undefined ? entry : { ...entry, changed: { at: entry.at, was, delivered: false } },
  ]
}

async function closeOpenQuestion(
  ctx: Ctx,
  task: Runtime & Partial<Pick<Task, "dir">>,
  words: string,
  options: AnswerOptions,
): Promise<
  Result<{ closed: boolean; question?: string; choice?: string; entry?: AnsweredQuestion }>
> {
  const open = options.open ?? (await openQuestion(ctx, task))
  if (open === null) return ok({ closed: false })
  const resolved = resolveAnswerPick(open, words, options)
  if (!resolved.ok) return resolved
  const history = await answeredQuestions(ctx, task)
  const replaced = history.findLast((a) => a.id === open.id)
  if (options.replaces !== undefined && (replaced?.at !== options.replaces || replaced.reopened))
    return err({ code: "bad_args", message: "that answer has changed since you saw it" })
  await recordSettledItems(ctx, task, open, resolved.data.picked, resolved.data.choice)
  const at = Math.max(ctx.clock.now(), (history.at(-1)?.at ?? 0) + 1)
  const entry = buildAnsweredEntry(open, resolved.data, options, at)
  await writeAnswered(
    ctx,
    task,
    options.replaces === undefined || replaced === undefined
      ? [...history, entry]
      : replacedAnswer(history, replaced, entry),
  )
  if (!options.preserveOpen) await ctx.fs.remove(openPath(task))
  if (open.id === PLACE_QUESTION_ID && task.dir !== undefined)
    await applyPlacePick(ctx, { dir: task.dir }, entry.choices ?? [], resolved.data.choice)
  await appendEvent(ctx, task, {
    event: "question_answered",
    id: open.id,
    ...(open.gate !== undefined ? { gate: open.gate } : {}),
    ...(open.item !== undefined ? { item: open.item } : {}),
  })
  return ok({ closed: true, question: open.question, choice: resolved.data.choice, entry })
}

/** Close the question that waits and record what was chosen. */
export async function answerQuestion(
  ctx: Ctx,
  task: Runtime & Partial<Pick<Task, "dir">>,
  words: string,
  options: AnswerOptions = {},
): Promise<
  Result<{ closed: boolean; question?: string; choice?: string; entry?: AnsweredQuestion }>
> {
  return options.held === true
    ? closeOpenQuestion(ctx, task, words, options)
    : withQuestionLock(ctx, task, () => closeOpenQuestion(ctx, task, words, options))
}
