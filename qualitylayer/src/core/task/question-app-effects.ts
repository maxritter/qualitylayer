import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { answerableGate, applyGatePick, questionIsOf } from "../gate/gate.ts"
import { markSet, needQuestionText, readNeeds } from "../need/need.ts"
import type { AnswerUpload } from "./answer-files.ts"
import { IN_OWN_WORDS } from "./prompt-words.ts"
import type { Question } from "./question.ts"
import type { HomeHost } from "./question-app-parse.ts"
import { readBatch } from "./question-batch.ts"
import type { Task } from "./store.ts"

export async function applyNeedChoice(
  ctx: Ctx,
  task: Task | HomeHost,
  open: Question,
  words: string,
): Promise<Result<void>> {
  if (!/^need-T\d+-/.test(open.id)) return ok(undefined)
  const need = (await readNeeds(ctx, task)).find(
    (entry) =>
      entry.state === "open" &&
      open.asked >= Math.max(entry.opened, entry.reopened?.at ?? 0) &&
      open.id.startsWith(`need-${entry.for}-`) &&
      open.question === needQuestionText(entry),
  )
  if (!need || (words !== "Done, it's set" && words !== "Not yet"))
    return err({ code: "bad_args", message: "that prerequisite or choice is no longer current" })
  if (words !== "Done, it's set") return ok(undefined)
  const set = await markSet(ctx, task, need.for, "Confirmed in the current question")
  return set.ok ? ok(undefined) : set
}

async function resolveOpenGate(ctx: Ctx, task: Task | HomeHost, open: Question) {
  const batch = await readBatch(ctx, task)
  if (open.item === undefined && batch?.questions.some((question) => question.id !== open.id))
    return err({ code: "bad_args", message: "answer the remaining questions before approval" })
  if (!("stage" in task))
    return err({ code: "bad_args", message: "a review question belongs to its task" })
  // The approval question of a Review sent back for a recheck still takes the person's Approve.
  const gate = await answerableGate(ctx, task, open)
  // So does one asked on an earlier opening of the Review that is open now (questionIsOf).
  if (gate === null || gate.target !== open.gate || !questionIsOf(gate, open))
    return err({ code: "bad_args", message: "this review is no longer open" })
  return ok({ task, gate })
}

export async function applyGateChoice(
  ctx: Ctx,
  task: Task | HomeHost,
  params: {
    open: Question
    words: string
    options: AnswerUpload & { expected?: Question; note?: string }
    /** The person's own words in the agent's chat, none of the choices. */
    typed: boolean
    originReceipt: string
  },
): Promise<Result<void>> {
  const { open, words, options, typed, originReceipt } = params
  if (open.gate === undefined) return ok(undefined)
  const resolved = await resolveOpenGate(ctx, task, open)
  if (!resolved.ok) return resolved
  const applied = await applyGatePick(ctx, resolved.data.task, resolved.data.gate, {
    item: open.item,
    pick: words,
    notes: options.note?.trim() || undefined,
    by: options.via === "chat" ? "chat" : "cockpit",
    choices: open.choices.map((c) => c.label),
    question: { id: open.id, number: open.number, receipt: originReceipt },
    typed,
    ...(open.gateId !== undefined ? { gateId: open.gateId } : {}),
  })
  if (!applied.ok) return applied
  return applied.data === "refused"
    ? err({
        code: "bad_args",
        message: typed ? IN_OWN_WORDS : "pick one of the choices for this question",
      })
    : ok(undefined)
}
