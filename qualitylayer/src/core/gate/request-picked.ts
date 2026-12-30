// "Approve and open a pull request", clicked in the agent's own dialog, is the person's word for the
// pull request of exactly that approval. Nothing QualityLayer or the agent wrote says so by itself: the
// click is read again from the client's own record of the session that runs the command.

import type { Ctx } from "../../ctx.ts"
import type { CallerSession } from "../run/session-caller.ts"
import { readShipRecord } from "../ship/choice.ts"
import { readRecord } from "../ship/landing-record.ts"
import { readPullRequestRecord } from "../ship/pr-record.ts"
import { createCommand } from "../ship/publish-choices.ts"
import { pushTarget } from "../ship/push-target.ts"
import { offersOwnChoices } from "../task/chat-questions.ts"
import { pickerCalls, readSessionProof, type SessionProof } from "../task/session-proof.ts"
import { RECORDED_PICKERS } from "../task/session-proof-types.ts"
import type { Task } from "../task/store.ts"
import { samePick } from "./gate-apply-pick.ts"
import { chatReview, chatReviewQuestions } from "./gate-chat.ts"
import { directCandidateMatches } from "./gate-direct-pick.ts"
import {
  APPROVE_PULL_REQUEST,
  approvedCommit,
  FINAL,
  type GateFile,
  readGate,
} from "./gate-types.ts"

/** What the agent runs once they picked it: the click is their word. */
export const pickedWords = (slug: string): string =>
  `When they pick “${APPROVE_PULL_REQUEST}”, run \`${createCommand(slug)}\`: the click is their word for it.`

/** Whether the checkout or the push stood elsewhere when the person was asked than when they approved. */
export function movedSince(gate: GateFile): boolean {
  const { approvedOn, shownHead, pushTo, earlierPlaces } = gate
  const place = approvedOn === undefined ? pushTo?.id : earlierPlaces?.[approvedOn]
  return (
    (shownHead !== undefined && shownHead !== approvedCommit(gate)) ||
    (place !== undefined && place !== pushTo?.id)
  )
}

/** The approval as this session's dialog gave it, while no later approval stands and its push goes where it said. */
async function standingPick(ctx: Ctx, task: Task, session: string): Promise<GateFile | null> {
  const gate = await readGate(ctx, task)
  if (gate?.target !== FINAL || gate.decision !== "approved" || gate.by !== "chat") return null
  if (gate.reopened) return null
  if (gate.session !== session || !samePick(gate.origin?.action ?? "", APPROVE_PULL_REQUEST))
    return null
  const later = (await readRecord(ctx, task))?.approvals.some(({ at }) => at > (gate.decided ?? 0))
  const there = (await pushTarget(ctx, task.repoRoot)).id
  return later || movedSince(gate) || gate.pushTo?.id !== there ? null : gate
}

/** Whether a request came of the approval already: the click opens one, once. */
const requestThere = async (ctx: Ctx, task: Task): Promise<boolean> =>
  (await readPullRequestRecord(ctx, task)) !== null ||
  (await readShipRecord(ctx, task))?.state === "open"

/** Whether the client's record says the person took this choice themselves, in QualityLayer's own dialog. */
async function clicked(ctx: Ctx, task: Task, proof: SessionProof): Promise<boolean> {
  // Grok's and Copilot's records hold only what the person answered, and name nobody.
  if (proof.by !== "person" && !RECORDED_PICKERS.has(proof.agent)) return false
  const gate = await readGate(ctx, task)
  if (gate === null) return false
  const asked = chatReviewQuestions(gate, await chatReview(ctx, task, FINAL))
  for (const answer of proof.answers) {
    if (answer.typed !== undefined || !samePick(answer.answer, APPROVE_PULL_REQUEST)) continue
    const input = { ...answer, session: proof.session, proof }
    for (const question of asked)
      if (
        offersOwnChoices(question, proof, answer) &&
        (await directCandidateMatches(ctx, question, input))
      )
        return true
  }
  return false
}

/** Whether the person asked for the pull request of the approval that stands by picking that choice. */
export async function requestPicked(
  ctx: Ctx,
  task: Task,
  { agent, session, cwd }: CallerSession,
): Promise<boolean> {
  const gate = await standingPick(ctx, task, session)
  if (gate === null || (await requestThere(ctx, task))) return false
  const request = { agent, session, cwd }
  for (const { callId, recordedAt } of await pickerCalls(ctx, request)) {
    if (recordedAt <= gate.opened || recordedAt > (gate.decided ?? 0)) continue
    const proof = await readSessionProof(ctx, { ...request, callId, waitMs: 0 })
    if (proof !== null && (await clicked(ctx, task, proof))) return true
  }
  return false
}
