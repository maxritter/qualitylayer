import { randomUUID } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import { resolveRepo } from "../paths.ts"
import { isArchived } from "../task/archive.ts"
import { matchesChatQuestion, offersOwnChoices } from "../task/chat-questions.ts"
import { consumePickedCall } from "../task/picked-calls.ts"
import { answerQuestion, openQuestion, requestMore } from "../task/question.ts"
import type { SessionProof } from "../task/session-proof.ts"
import { approvesInAgent } from "../task/sides.ts"
import { isTerminal, listTasks, type Task } from "../task/store.ts"
import { applyGatePick } from "./gate-apply-pick.ts"
import { isTerminalOwnerMismatch } from "./gate-chat-approval.ts"
import {
  type DirectPickMatch,
  identityOpenedAt,
  matchDirectChatReview,
  verifyDirectPickTarget,
} from "./gate-direct-pick.ts"
import { answerableGate } from "./gate-phase.ts"
import { type GateFile, type PickedAnswer, PLAN_TARGET, questionIsOf, same } from "./gate-types.ts"

export { recordChatApproval } from "./gate-chat-approval.ts"

type OpenQuestion = NonNullable<Awaited<ReturnType<typeof openQuestion>>>

type PickedMatch =
  | DirectPickMatch
  | {
      task: Task
      gate: GateFile
      item: string | undefined
      question: { id: string; number: number }
      direct?: undefined
    }

async function questionMatchesPick(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  asked: OpenQuestion | null,
  input: PickedAnswer,
): Promise<boolean> {
  if (asked?.gate !== gate.target || asked.session !== input.session || !questionIsOf(gate, asked))
    return false
  return approvesInAgent(task) && input.proof
    ? matchesChatQuestion(ctx, asked, input.question, input.proof.agent)
    : same(asked.question, input.question)
}

async function findSinglePickedMatch(ctx: Ctx, input: PickedAnswer): Promise<PickedMatch | null> {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return null
  const mine: PickedMatch[] = []
  for (const task of await listTasks(ctx, repo.data)) {
    if (isTerminal(task.stage) || (await isArchived(ctx, task))) continue
    const asked = await openQuestion(ctx, task)
    const gate = await answerableGate(ctx, task, asked)
    if (
      gate?.session === input.session &&
      asked &&
      (await questionMatchesPick(ctx, task, gate, asked, input))
    ) {
      mine.push({ task, gate, item: asked.item, question: { id: asked.id, number: asked.number } })
      continue
    }
    const direct = await matchDirectChatReview(ctx, task, input)
    if (direct) mine.push(direct)
  }
  return mine.length === 1 ? (mine[0] ?? null) : null
}

function proofContainsAnswer(input: PickedAnswer): boolean {
  if (!input.proof) return false
  return input.proof.answers.some(
    (answer) =>
      answer.question === input.question &&
      answer.answer === input.answer &&
      answer.notes === input.notes,
  )
}

async function verifyPickTarget(
  ctx: Ctx,
  match: PickedMatch,
  input: PickedAnswer,
  proof: SessionProof,
) {
  if (match.direct) return verifyDirectPickTarget(ctx, match, input)
  const asked = await openQuestion(ctx, match.task)
  const current = await answerableGate(ctx, match.task, asked)
  if (!current || !asked || current.id !== match.gate.id || asked.id !== match.question.id)
    return null
  const validSession =
    asked.gate === current.target && asked.session === input.session && questionIsOf(current, asked)
  if (!validSession || !(await matchesChatQuestion(ctx, asked, input.question, proof.agent)))
    return null
  return {
    id: asked.id,
    question: input.question,
    session: input.session,
    openedAt: Math.max(asked.asked, asked.found?.at ?? 0),
    ...identityOpenedAt(current, asked),
  }
}

async function applyVerifiedPick(
  ctx: Ctx,
  match: PickedMatch,
  input: PickedAnswer,
  pick: string,
): Promise<boolean> {
  const asked = match.direct ?? (await openQuestion(ctx, match.task))
  if (!asked || !input.proof) return false
  if (match.item === undefined && !offersOwnChoices(asked, input.proof, input)) return false
  if (/^(?:tell me )?more$/i.test(pick)) {
    return match.direct
      ? true
      : (await requestMore(ctx, match.task, asked.id, input.notes ?? "", asked)).ok
  }
  const receipt = randomUUID()
  const applied = await applyGatePick(ctx, match.task, match.gate, {
    item: match.item,
    pick: pick.replace(/ \(Recommended\)$/, ""),
    notes: input.notes,
    by: "chat",
    choices: asked.choices.map((c) => c.label),
    question: { ...match.question, receipt },
    typed: input.typed !== undefined,
    ...(asked.gateId !== undefined ? { gateId: asked.gateId } : {}),
  })
  if (!applied.ok || applied.data === "refused") return false
  const keepOpen =
    Boolean(match.direct) ||
    (match.gate.target === PLAN_TARGET &&
      (same(pick, "Give feedback") || same(pick, "Show the Plan")))
  if (!keepOpen)
    await answerQuestion(ctx, match.task, pick, { via: "chat", originReceipt: receipt })
  return true
}

/**
 * The person answered a question of a gate's chat review (the agent's hook passes the pick on). It
 * counts only for the open gate this very session opened, and only for the question the agent
 * showed for it: on a decision it is the person's answer to that item, and on the approval question
 * it is the decision itself, recorded as the person's (`by: chat`). Nothing the agent runs can
 * reach this: the pick comes from the hook of the tool that asked the person.
 * Returns whether a pick was recorded.
 */
export async function recordPickedAnswer(ctx: Ctx, input: PickedAnswer): Promise<boolean> {
  const pick = input.answer.trim()
  if (input.session === "" || pick === "" || !proofContainsAnswer(input)) return false
  const proof = input.proof
  if (!proof) return false
  const only = await findSinglePickedMatch(ctx, input)
  if (only === null || (await isTerminalOwnerMismatch(ctx, only.task, input.session))) return false
  return consumePickedCall(ctx, only.task, proof, {
    target: () => verifyPickTarget(ctx, only, input, proof),
    apply: () => applyVerifiedPick(ctx, only, input, pick),
  })
}
