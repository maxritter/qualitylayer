// An answer the person picked in the agent's own dialog, as `qualitylayer question answered` reports it.

import { reconcilePickerCompletions } from "../../core/task/picker-completion.ts"
import { heldIn } from "../../core/task/prompts.ts"
import {
  agentSession,
  answeredQuestions,
  openQuestion,
  takeMeanwhile,
} from "../../core/task/question.ts"
import { readBatch } from "../../core/task/question-batch.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { Host } from "./question-shared.ts"

/**
 * What the person picked in the agent's own dialog, read from the session's record. An agent reports
 * a pick with the same command as typed words, though no message of the person's holds it: the pick
 * itself is the proof, and saying it a second time changes nothing.
 */
export async function pickedAnswer(
  ctx: Ctx,
  task: Host,
  raw: string,
  id: string | undefined,
): Promise<Result<unknown> | null> {
  const waiting = [
    await openQuestion(ctx, task),
    ...((await readBatch(ctx, task))?.questions ?? []),
  ].filter((question) => question !== null)
  await reconcilePickerCompletions(ctx, task).catch(() => {})
  const saved = (await answeredQuestions(ctx, task)).findLast(
    (entry) => !entry.reopened && (id === undefined || entry.id === id),
  )
  if (saved?.id === undefined || saved.via !== "chat") return null
  const question = waiting.find((entry) => entry.id === saved.id)
  // Asked again since: that one waits for its own answer.
  if (question !== undefined && saved.at < question.asked) return null
  const mine = question?.session == null || question.session === agentSession(ctx.env)
  // Recorded by this very call, or named again by its id in the same words.
  const told = question !== undefined || (id !== undefined && heldIn(raw, saved.choice, false))
  if (!mine || !told) return null
  return ok({ answered: saved, recorded: true, ...(await takeMeanwhile(ctx, task)) })
}
