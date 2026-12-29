import type { Ctx } from "../../ctx.ts"
import type { BatchAnswer } from "../../interaction/contracts.ts"
import { readGate } from "../gate/gate.ts"
import { matchesChatQuestion, offersOwnChoices, terminalTaskFor } from "./chat-questions.ts"
import { consumePickedCall, type PickedTarget } from "./picked-calls.ts"
import { matchOptions, type Question } from "./question.ts"
import { answerBatch } from "./question-batch-answer.ts"
import { readBatch } from "./question-batch-store.ts"
import type { SessionAnswer, SessionProof } from "./session-proof.ts"
import { askedInAgent } from "./sides.ts"
import type { Task } from "./store.ts"
import { typedAnswer } from "./typed-choice.ts"

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

function labelIndexFor(q: Question, label: string, source: "native" | "typed"): number {
  const plain = label.replace(/\(Recommended\)$/i, "").trim()
  if (source !== "typed") return q.choices.findIndex((choice) => sameText(choice.label, plain))
  // Words beside the choice stay words: answering records them as the note of the choice.
  const own = typedAnswer(plain, q.choices, { recommended: q.recommended, own: true })
  if (own.kind === "choice" && own.note !== undefined) return -1
  const found =
    own.kind === "choice" ? own : typedAnswer(plain, q.choices, { recommended: q.recommended })
  return found.kind === "choice" ? found.index : -1
}

/** Preserve the complete native selection; Other remains the person's own words. */
export function pickedBatchAnswer(
  q: Question,
  batch: string,
  answer: SessionAnswer,
  source: "native" | "typed" = "native",
): BatchAnswer {
  const base = { batch, id: q.id }
  const labels = answer.labels ?? [answer.answer]
  if (labels.length === 1) {
    const text = labels[0]?.trim() ?? ""
    if (/^(?:tell me )?more$/i.test(text)) return { ...base, more: { request: answer.notes ?? "" } }
    if (/^(?:not sure|unsure)$/i.test(text)) return { ...base, unsure: true }
  }
  const picks = labels.map((label) => labelIndexFor(q, label, source))
  if (picks.length && picks.every((index) => index >= 0 && index < q.choices.length)) {
    if (q.multi) return { ...base, choices: picks }
    if (picks.length === 1) return { ...base, choice: picks[0] as number }
  }
  const numbered = source === "typed" && q.multi ? matchOptions(answer.answer, q.choices) : null
  return numbered ? { ...base, choices: numbered } : { ...base, text: answer.answer }
}

type BatchCandidate = {
  task: Task
  batch: string
  q: Question
  openedAt: number
  gateOpenedAt?: number
}

async function findSingleBatchCandidate(
  ctx: Ctx,
  pick: { session: string; question: string; proof: SessionProof },
): Promise<BatchCandidate | null> {
  const task = await terminalTaskFor(ctx, pick.session)
  if (!task) return null
  const batch = await readBatch(ctx, task)
  if (batch?.session !== pick.session || (batch.agent && batch.agent !== pick.proof.agent))
    return null
  if (!askedInAgent(task, batch.questions)) return null
  const candidates: BatchCandidate[] = []
  for (const q of batch.questions) {
    if (!(await matchesChatQuestion(ctx, q, pick.question, pick.proof.agent))) continue
    const gate = q.gate ? await readGate(ctx, task) : null
    candidates.push({
      task,
      batch: batch.id,
      q,
      openedAt: Math.max(q.asked, q.found?.at ?? 0),
      ...(gate ? { gateOpenedAt: gate.opened } : {}),
    })
  }
  return candidates.length === 1 ? (candidates[0] ?? null) : null
}

function sameOpenBatchQuestion(q: Question | undefined, expected: Question): boolean {
  if (!q || q.question !== expected.question || q.asked !== expected.asked) return false
  return q.gateId === expected.gateId && q.found?.at === expected.found?.at
}

/** Native answers count only for one current Terminal member in the session's bound task. */
export async function recordPickedBatchAnswer(
  ctx: Ctx,
  pick: { session: string; question: string; answer: string; notes?: string; proof: SessionProof },
): Promise<boolean> {
  const proofMatches =
    Boolean(pick.session) &&
    pick.proof?.session === pick.session &&
    pick.proof.answers.some(
      (answer) =>
        sameText(answer.question, pick.question) &&
        answer.answer === pick.answer &&
        answer.notes === pick.notes,
    )
  if (!proofMatches) return false
  const only = await findSingleBatchCandidate(ctx, pick)
  if (!only) return false
  const target: PickedTarget = {
    id: only.q.id,
    question: pick.question,
    session: pick.session,
    openedAt: only.openedAt,
    ...(only.gateOpenedAt !== undefined ? { gateOpenedAt: only.gateOpenedAt } : {}),
  }
  return consumePickedCall(ctx, only.task, pick.proof, {
    target: async () => {
      const current = await readBatch(ctx, only.task, only.batch)
      const q = current?.questions.find((entry) => entry.id === only.q.id)
      return sameOpenBatchQuestion(q, only.q) ? target : null
    },
    apply: async (answer) =>
      (!only.q.gate || only.q.item !== undefined || offersOwnChoices(only.q, pick.proof, answer)) &&
      (
        await answerBatch(ctx, only.task, pickedBatchAnswer(only.q, only.batch, answer), {
          via: "chat",
          expected: only.q,
        })
      ).ok,
  })
}
