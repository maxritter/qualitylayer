import type { Ctx } from "../../ctx.ts"
import { matchesChatQuestion, rewordedApproval } from "../task/chat-questions.ts"
import type { Question } from "../task/question.ts"
import type { SessionProof } from "../task/session-proof.ts"
import { approvesInAgent } from "../task/sides.ts"
import type { Task } from "../task/store.ts"
import { chatReview, chatReviewQuestions } from "./gate-chat.ts"
import { recheckedReview } from "./gate-phase.ts"
import { type GateFile, gateKey, openGate, type PickedAnswer, same } from "./gate-types.ts"

export type DirectPickMatch = {
  task: Task
  gate: GateFile
  item: string | undefined
  question: { id: string; number: number }
  direct: Question
}

/**
 * The opening time a native pick is judged against: the pick's call must have been made after the
 * Review it was shown for opened.
 */
export function identityOpenedAt(
  gate: GateFile,
  question: { gateId?: string },
): { gateOpenedAt?: number } {
  const named = question.gateId
  if (named === undefined || named === gateKey(gate)) return { gateOpenedAt: gate.opened }
  const kept = gate.earlierOpened?.[named]
  if (typeof kept === "number" && Number.isFinite(kept)) return { gateOpenedAt: kept }
  return /^\d{10,16}$/.test(named) ? { gateOpenedAt: Number(named) } : {}
}

function inputHasMatchingId(
  proof: SessionProof | undefined,
  id: string,
  question: string,
): boolean {
  const raw = proof?.input
  if (!raw || typeof raw !== "object" || !("questions" in raw)) return false
  const list = (raw as { questions?: unknown }).questions
  if (!Array.isArray(list)) return false
  return list.some((entry) => {
    if (!entry || typeof entry !== "object") return false
    const record = entry as { id?: unknown; question?: unknown }
    return (
      record.id === id && typeof record.question === "string" && same(record.question, question)
    )
  })
}

export async function directCandidateMatches(
  ctx: Ctx,
  candidate: Question,
  input: PickedAnswer,
): Promise<boolean> {
  if (!input.proof) return false
  if (await matchesChatQuestion(ctx, candidate, input.question, input.proof.agent)) return true
  if (rewordedApproval(candidate, input.proof, input)) return true
  const trimmed = input.question.trim().toLowerCase()
  const base = candidate.question.trim().toLowerCase()
  return trimmed.startsWith(base) && inputHasMatchingId(input.proof, candidate.id, input.question)
}

async function openDirectGate(ctx: Ctx, task: Task, session: string): Promise<GateFile | null> {
  if (!approvesInAgent(task)) return null
  const gate = (await openGate(ctx, task)) ?? (await recheckedReview(ctx, task))
  return gate?.decision === "pending" && gate.session === session ? gate : null
}

export async function matchDirectChatReview(
  ctx: Ctx,
  task: Task,
  input: PickedAnswer,
): Promise<DirectPickMatch | null> {
  const gate = await openDirectGate(ctx, task, input.session)
  if (!gate) return null
  const candidates = chatReviewQuestions(gate, await chatReview(ctx, task, gate.target))
  const matched: Question[] = []
  for (const candidate of candidates) {
    if (await directCandidateMatches(ctx, candidate, input)) matched.push(candidate)
  }
  const only = matched.length === 1 ? matched[0] : undefined
  if (!only) return null
  return {
    task,
    gate,
    item: only.item,
    question: { id: only.id, number: only.number },
    direct: only,
  }
}

export async function verifyDirectPickTarget(
  ctx: Ctx,
  match: DirectPickMatch,
  input: PickedAnswer,
) {
  const current = await openDirectGate(ctx, match.task, input.session)
  if (!current || current.id !== match.gate.id) return null
  const candidates = chatReviewQuestions(current, await chatReview(ctx, match.task, current.target))
  const candidate = candidates.find((entry) => entry.id === match.direct.id)
  if (!candidate || !(await directCandidateMatches(ctx, candidate, input))) return null
  return {
    id: candidate.id,
    question: input.question,
    session: input.session,
    openedAt: current.opened,
    ...identityOpenedAt(current, candidate),
  }
}
